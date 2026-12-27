// Visual fingerprint of the area around a login field. Pure functions.
//
// The area is a fixed number of CSS pixels anchored to the field, not the whole
// window: a login card looks the same around its field on a large monitor and on
// a phone, while the rest of the page changes completely.
//
// The fingerprint is a 36x42 grid (one cell is 10x10 CSS pixels) with three
// signed channels: how much lighter or darker, redder or greener, bluer or
// yellower a cell is than the background. Blank cells are zero and add nothing
// to the similarity, so two mostly white pages do not look alike.

export const GRID_W = 36;
export const GRID_H = 42;
/** Samples per cell side in the input image. */
const OVERSAMPLE = 5;
export const IMAGE_W = GRID_W * OVERSAMPLE;
export const IMAGE_H = GRID_H * OVERSAMPLE;

/** Area to look at, in CSS pixels, relative to the left edge and vertical centre of the field. */
export const AREA = { left: -20, top: -220, width: GRID_W * 10, height: GRID_H * 10 };

const CELLS = GRID_W * GRID_H;
const CHANNELS = 3;
/** Tolerated misalignment, in cells. */
const MAX_SHIFT = 2;

/** `rgba` is the area scaled to IMAGE_W x IMAGE_H; transparent pixels are outside the window. */
export function fingerprint(rgba: Uint8ClampedArray | Uint8Array): Int8Array {
  const background = dominantColor(rgba);
  const grid = new Float32Array(CELLS * CHANNELS);
  for (let y = 0; y < IMAGE_H; y++) {
    for (let x = 0; x < IMAGE_W; x++) {
      const p = (y * IMAGE_W + x) * 4;
      if (rgba[p + 3]! < 128) continue;
      const r = rgba[p]! - background[0];
      const g = rgba[p + 1]! - background[1];
      const b = rgba[p + 2]! - background[2];
      // Fade out faint differences: shadows, gradients, compression noise.
      const strength = clamp01((Math.max(Math.abs(r), Math.abs(g), Math.abs(b)) - 24) / 24) / 255 / OVERSAMPLE ** 2;
      if (!strength) continue;
      const cell = Math.floor(y / OVERSAMPLE) * GRID_W + Math.floor(x / OVERSAMPLE);
      grid[cell]! += (0.299 * r + 0.587 * g + 0.114 * b) * strength;
      grid[CELLS + cell]! += ((r - g) / 1.5) * strength;
      grid[2 * CELLS + cell]! += ((b - (r + g) / 2) / 1.5) * strength;
    }
  }
  // The square root keeps text and logos relevant next to a large solid button.
  return Int8Array.from(blur(grid), (v) => Math.round(Math.sign(v) * Math.sqrt(Math.min(1, Math.abs(v))) * 127));
}

/** Similarity in [0,1], tolerating a small misalignment. `from` and `to` are rows of the grid. */
export function similarity(a: Int8Array, b: Int8Array, from = 0, to = GRID_H): number {
  const norm = Math.sqrt(energy(a, from, to) * energy(b, from, to));
  if (!norm) return 0;
  let best = 0;
  for (let dy = -MAX_SHIFT; dy <= MAX_SHIFT; dy++) {
    for (let dx = -MAX_SHIFT; dx <= MAX_SHIFT; dx++) {
      let dot = 0;
      for (let c = 0; c < a.length; c += CELLS) {
        for (let y = from + Math.max(0, dy); y < to + Math.min(0, dy); y++) {
          for (let x = Math.max(0, dx); x < GRID_W + Math.min(0, dx); x++) {
            dot += a[c + y * GRID_W + x]! * b[c + (y - dy) * GRID_W + x - dx]!;
          }
        }
      }
      best = Math.max(best, dot);
    }
  }
  return best / norm;
}

/** The parts above and below this row are compared on their own: the logo with the title, and the form. */
const FORM_ROW = 20;

/** Similarity of the part that is less alike. Many logins have the same form under another logo. */
export function weakestPart(a: Int8Array, b: Int8Array): number {
  return Math.min(similarity(a, b, 0, FORM_ROW), similarity(a, b, FORM_ROW));
}

/** Where something is drawn, whatever its colour: the same for a dark copy of a light page. */
export function shapeOf(print: Int8Array): Int8Array {
  return Int8Array.from({ length: CELLS }, (_, i) => Math.max(Math.abs(print[i]!), Math.abs(print[CELLS + i]!), Math.abs(print[2 * CELLS + i]!)));
}

export function encode(print: Int8Array): string {
  let s = '';
  for (const v of print) s += String.fromCharCode(v & 0xff);
  return btoa(s);
}

/** Returns null for anything that is not a fingerprint, e.g. from an older version. */
export function decode(text: unknown, length = CELLS * CHANNELS): Int8Array | null {
  if (typeof text !== 'string') return null;
  try {
    const s = atob(text);
    return s.length === length ? Int8Array.from(s, (c) => c.charCodeAt(0)) : null;
  } catch {
    return null;
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function energy(v: Int8Array, from: number, to: number): number {
  let e = 0;
  for (let c = 0; c < v.length; c += CELLS) {
    for (let i = c + from * GRID_W; i < c + to * GRID_W; i++) e += v[i]! ** 2;
  }
  return e;
}

/** Average colour of the most common brightness level. */
function dominantColor(rgba: Uint8ClampedArray | Uint8Array): [number, number, number] {
  const sums = Array.from({ length: 32 }, () => [0, 0, 0, 0] as [number, number, number, number]);
  for (let p = 0; p < rgba.length; p += 4) {
    if (rgba[p + 3]! < 128) continue;
    const s = sums[Math.floor((0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!) / 8)]!;
    s[0] += rgba[p]!;
    s[1] += rgba[p + 1]!;
    s[2] += rgba[p + 2]!;
    s[3]++;
  }
  const top = sums.reduce((a, b) => (b[3] > a[3] ? b : a));
  const n = top[3] || 1;
  return [top[0] / n, top[1] / n, top[2] / n];
}

/** Separable [1 2 1]/4 blur of each channel. */
function blur(src: Float32Array): Float32Array {
  const pass = (from: Float32Array, step: number, size: number, index: (v: number) => number) => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i++) {
      const pos = index(i);
      to[i] = from[i]! / 2 + (pos > 0 ? from[i - step]! / 4 : 0) + (pos < size - 1 ? from[i + step]! / 4 : 0);
    }
    return to;
  };
  const horizontal = pass(src, 1, GRID_W, (i) => i % GRID_W);
  return pass(horizontal, GRID_W, GRID_H, (i) => Math.floor((i % CELLS) / GRID_W));
}
