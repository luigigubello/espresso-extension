import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeLogo, findMarks, logoPrint, logoSimilarity, markIn, type Box, type Picture } from '../src/shared/logo.ts';
import { encode } from '../src/shared/fingerprint.ts';

type Color = [number, number, number];
type Rect = Box & { color: Color };
const WHITE: Color = [255, 255, 255];
const GREY: Color = [90, 90, 90];

function picture(rects: Rect[], background: Color = WHITE, width = 600, height = 300): Picture {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...background, 255], i * 4);
  for (const r of rects) {
    for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) data.set([...r.color, 255], (y * width + x) * 4);
  }
  return { data, width, height };
}

/** Four coloured squares and a word of five letters. `scale` 10 is 110x24 pixels. */
function logo(x: number, y: number, scale = 10, colors: Color[] = [[242, 80, 34], [127, 186, 0], [0, 164, 239], [255, 185, 0]]): Rect[] {
  const at = (dx: number, dy: number, w: number, h: number, color: Color): Rect => ({
    x: x + Math.round((dx * scale) / 10),
    y: y + Math.round((dy * scale) / 10),
    width: Math.round((w * scale) / 10),
    height: Math.round((h * scale) / 10),
    color,
  });
  return [
    ...colors.map((c, i) => at((i % 2) * 13, i > 1 ? 13 : 0, 11, 11, c)),
    ...[0, 1, 2, 3, 4].map((i) => at(34 + i * 16, 4 + (i % 2) * 5, 10, 16 - (i % 2) * 5, GREY)),
  ];
}
const frame = (b: Box, color: Color): Rect[] => [{ ...b, color }, { x: b.x + 1, y: b.y + 1, width: b.width - 2, height: b.height - 2, color: WHITE }];
const only = (p: Picture) => {
  const marks = findMarks(p);
  assert.equal(marks.length, 1, JSON.stringify(marks));
  return logoPrint(p, marks[0]!);
};

test('the pieces of a logo are one mark', () => {
  const [mark, ...others] = findMarks(picture(logo(40, 30)));
  assert.deepEqual(others, []);
  assert.ok(Math.abs(mark!.x - 40) <= 1 && Math.abs(mark!.y - 30) <= 1 && Math.abs(mark!.width - 108) <= 2 && Math.abs(mark!.height - 24) <= 2, JSON.stringify(mark));
});

test('icons and names inside buttons, small texts and large pictures are not marks', () => {
  const button = { x: 40, y: 100, width: 300, height: 50 };
  const empty = findMarks(picture(frame(button, [180, 180, 180])));
  assert.deepEqual(findMarks(picture([...frame(button, [180, 180, 180]), ...logo(130, 113)])), empty, 'only the button itself');
  assert.deepEqual(findMarks(picture([{ x: 40, y: 40, width: 16, height: 16, color: GREY }])), []);
  assert.deepEqual(findMarks(picture([{ x: 40, y: 40, width: 200, height: 12, color: GREY }])), []);
  assert.deepEqual(findMarks(picture([{ x: 40, y: 40, width: 400, height: 200, color: GREY }])), []);
  assert.deepEqual(findMarks(picture([])), []);
});

test('a logo is the same at another size, place and background, and not with other colours', () => {
  const a = only(picture(logo(40, 30)));
  assert.ok(logoSimilarity(a, a) > 0.999);
  for (const p of [picture(logo(300, 200)), picture(logo(40, 30, 12)), picture(logo(40, 30, 9)), picture(logo(40, 30), [225, 235, 250])]) {
    assert.ok(logoSimilarity(a, only(p)) > 0.92, String(logoSimilarity(a, only(p))));
  }
  const blue: Color = [0, 103, 184];
  assert.ok(logoSimilarity(a, only(picture(logo(40, 30, 10, [blue, blue, blue, blue])))) < 0.9);
  assert.ok(logoSimilarity(a, only(picture([{ x: 40, y: 30, width: 40, height: 40, color: blue }]))) < 0.5);
});

test('the element that a page calls its logo leads to the mark in it', () => {
  const p = picture([...logo(40, 30), { x: 400, y: 30, width: 60, height: 60, color: GREY }]);
  const marks = findMarks(p);
  assert.equal(marks.length, 2);
  assert.equal(markIn({ x: 20, y: 20, width: 200, height: 50 }, marks)?.x, marks.find((m) => m.x < 100)!.x);
  assert.equal(markIn({ x: 50, y: 30, width: 20, height: 20 }, marks), null);
});

test('encode and decode', () => {
  const a = only(picture(logo(40, 30)));
  assert.deepEqual(decodeLogo(encode(a)), a);
  for (const wrong of [undefined, '', 'ffff']) assert.equal(decodeLogo(wrong), null);
});
