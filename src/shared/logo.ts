// Finds the marks (logos, icons, titles) of a page in its screenshot and turns
// each into a small colour grid. Pure functions.
//
// The page is not asked where its logo is, because a hostile one would lie: every
// mark is compared with the logos of the protected services.

import { decode } from './fingerprint.ts';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Pixels, 4 bytes each. */
export interface Picture {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

const GRID = 24;
const CELLS = GRID * GRID;
/** Blank border around the mark, as a part of its longest side. */
const MARGIN = 0.075;

/** Difference between two neighbouring pixels that counts as an edge. */
const EDGE = 28;
/** Edges this close, in CSS pixels, belong to the same mark: letters of a word, parts of a logo. */
const GAP_X = 14;
const GAP_Y = 8;
/** Smaller marks are icons and lines of text. */
const MIN_LONG_SIDE = 26;
const MIN_HEIGHT = 18;
const MAX_WIDTH = 330;
const MAX_HEIGHT = 130;
/** What is inside a frame up to this size is a button. "Continue with Google" is on honest pages too. */
const BUTTON = { width: 500, height: 70 };

/** A piece of a row with edges, and the mark it belongs to. */
interface Run {
  from: number;
  to: number;
  mark: number;
}

/** `picture` has one pixel for each CSS pixel. */
export function findMarks({ data, width, height }: Picture): Box[] {
  const parent: number[] = [];
  const boxes: Array<{ left: number; top: number; right: number; bottom: number }> = [];
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const join = (a: number, b: number): number => {
    const [to, from] = [root(a), root(b)];
    if (to === from) return to;
    parent[from] = to;
    const [t, f] = [boxes[to]!, boxes[from]!];
    boxes[to] = { left: Math.min(t.left, f.left), top: Math.min(t.top, f.top), right: Math.max(t.right, f.right), bottom: Math.max(t.bottom, f.bottom) };
    return to;
  };

  const above: Run[][] = [];
  for (let y = 1; y < height; y++) {
    const runs: Run[] = [];
    let last: Run | undefined;
    for (let x = 1; x < width; x++) {
      if (!isEdge(data, (y * width + x) * 4, width * 4)) continue;
      if (last && x - last.to <= GAP_X) last.to = x;
      else runs.push((last = { from: x, to: x, mark: -1 }));
    }
    for (const run of runs) {
      run.mark = parent.push(parent.length) - 1;
      boxes.push({ left: run.from, top: y, right: run.to, bottom: y });
      for (const row of above) {
        for (const r of row) {
          if (r.from > run.to + GAP_X) break;
          if (r.to >= run.from - GAP_X) join(r.mark, run.mark);
        }
      }
    }
    above.unshift(runs);
    if (above.length > GAP_Y) above.pop();
  }

  const all = boxes
    .filter((_, i) => parent[i] === i)
    .map((b): Box => ({ x: b.left, y: b.top, width: b.right - b.left + 1, height: b.bottom - b.top + 1 }));
  const buttons = all.filter((b) => b.width <= BUTTON.width && b.height <= BUTTON.height && b.height >= MIN_HEIGHT);
  return all.filter(
    (b) =>
      b.height >= MIN_HEIGHT &&
      b.height <= MAX_HEIGHT &&
      b.width <= MAX_WIDTH &&
      Math.max(b.width, b.height) >= MIN_LONG_SIDE &&
      !buttons.some((o) => o !== b && contains(o, b)),
  );
}

function contains(outer: Box, inner: Box): boolean {
  return outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;
}

/**
 * The mark drawn by an element that a genuine page calls its logo. The element
 * may be larger than what it shows.
 */
export function markIn(element: Box, marks: readonly Box[]): Box | null {
  const slack = 3;
  const area = { x: element.x - slack, y: element.y - slack, width: element.width + 2 * slack, height: element.height + 2 * slack };
  return marks.filter((m) => contains(area, m)).sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
}

function isEdge(data: Picture['data'], p: number, row: number): boolean {
  for (let c = p; c < p + 3; c++) {
    if (Math.abs(data[c]! - data[c - 4]!) > EDGE || Math.abs(data[c]! - data[c - row]!) > EDGE) return true;
  }
  return false;
}

/** The mark centred in a square, as differences from the colour around it. */
export function logoPrint(picture: Picture, box: Box): Int8Array {
  const { data, width } = picture;
  const [r0, g0, b0] = colorAround(picture, box);
  const side = Math.max(box.width, box.height) * (1 + 2 * MARGIN);
  const step = side / GRID; // CSS pixels in a cell
  const left = box.x + (box.width - side) / 2;
  const top = box.y + (box.height - side) / 2;
  const out = new Int8Array(CELLS * 3);
  for (let cell = 0; cell < CELLS; cell++) {
    const x0 = left + (cell % GRID) * step;
    const y0 = top + Math.floor(cell / GRID) * step;
    let r = 0;
    let g = 0;
    let b = 0;
    // What is outside the box is blank, even if something else is there.
    for (let y = Math.max(box.y, Math.floor(y0)); y < Math.min(box.y + box.height, y0 + step); y++) {
      for (let x = Math.max(box.x, Math.floor(x0)); x < Math.min(box.x + box.width, x0 + step); x++) {
        const part = ((Math.min(x + 1, x0 + step) - Math.max(x, x0)) * (Math.min(y + 1, y0 + step) - Math.max(y, y0))) / (step * step);
        const p = (y * width + x) * 4;
        r += (data[p]! - r0) * part;
        g += (data[p + 1]! - g0) * part;
        b += (data[p + 2]! - b0) * part;
      }
    }
    out[cell] = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 0.49);
    out[CELLS + cell] = Math.round((r - g) / 3);
    out[2 * CELLS + cell] = Math.round((b - (r + g) / 2) / 3);
  }
  return out;
}

export function decodeLogo(text: unknown): Int8Array | null {
  return decode(text, CELLS * 3);
}

/** Similarity in [0,1] of two logos. */
export function logoSimilarity(a: Int8Array, b: Int8Array): number {
  let dot = 0;
  let ea = 0;
  let eb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    ea += a[i]! ** 2;
    eb += b[i]! ** 2;
  }
  return ea && eb ? Math.max(0, dot / Math.sqrt(ea * eb)) : 0;
}

/** The most common colour right above and below the box. */
function colorAround({ data, width, height }: Picture, box: Box): [number, number, number] {
  const count = new Map<number, number>();
  let best = 0xffffff;
  for (const y of [box.y - 2, box.y + box.height + 1]) {
    if (y < 0 || y >= height) continue;
    for (let x = box.x; x < box.x + box.width; x++) {
      const p = (y * width + x) * 4;
      const color = (data[p]! << 16) | (data[p + 1]! << 8) | data[p + 2]!;
      const n = (count.get(color) ?? 0) + 1;
      count.set(color, n);
      if (n > (count.get(best) ?? 0)) best = color;
    }
  }
  return [best >> 16, (best >> 8) & 0xff, best & 0xff];
}
