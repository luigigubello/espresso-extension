import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode, encode, fingerprint, IMAGE_H, IMAGE_W, shapeOf, similarity, weakestPart } from '../src/shared/fingerprint.ts';

type Color = [number, number, number];
type Rect = { x: number; y: number; w: number; h: number; color: Color };
const WHITE: Color = [255, 255, 255];
const TEXT: Color = [40, 40, 40];
const BLUE: Color = [0, 103, 184];

/** Paints rectangles, in CSS pixels, on the 360x420 area around the field. */
function paint(rects: Rect[], background: Color = WHITE): Uint8Array {
  const out = new Uint8Array(IMAGE_W * IMAGE_H * 4);
  for (let y = 0; y < IMAGE_H; y++) {
    for (let x = 0; x < IMAGE_W; x++) {
      const hit = rects.findLast((r) => x * 2 >= r.x && x * 2 < r.x + r.w && y * 2 >= r.y && y * 2 < r.y + r.h);
      out.set([...(hit?.color ?? background), 255], (y * IMAGE_W + x) * 4);
    }
  }
  return out;
}

const login = (dx = 0, button: Color = BLUE): Rect[] => [
  { x: 20 + dx, y: 120, w: 12, h: 12, color: [242, 80, 34] },
  { x: 34 + dx, y: 120, w: 12, h: 12, color: [127, 186, 0] },
  { x: 50 + dx, y: 124, w: 80, h: 12, color: [115, 115, 115] },
  { x: 20 + dx, y: 165, w: 80, h: 18, color: TEXT },
  { x: 20 + dx, y: 236, w: 330, h: 2, color: TEXT },
  { x: 240 + dx, y: 330, w: 108, h: 32, color: button },
];

test('the same login matches, also slightly moved or with small changes', () => {
  const a = fingerprint(paint(login()));
  assert.ok(similarity(a, a) > 0.999);
  assert.ok(similarity(a, fingerprint(paint(login(8)))) > 0.9);
  assert.ok(similarity(a, fingerprint(paint(login(), [250, 250, 250]))) > 0.95);
});

test('mostly blank pages do not look alike', () => {
  const a = fingerprint(paint(login()));
  const blank = fingerprint(paint([]));
  const plain = fingerprint(paint([{ x: 20, y: 205, w: 200, h: 2, color: TEXT }, { x: 20, y: 235, w: 200, h: 2, color: TEXT }]));
  assert.equal(similarity(a, blank), 0);
  assert.equal(similarity(blank, blank), 0);
  assert.ok(similarity(a, plain) < 0.6, String(similarity(a, plain)));
});

test('colours and light or dark theme matter', () => {
  const a = fingerprint(paint(login()));
  // Recolouring the button makes it less similar, but it is still a clone.
  const recoloured = similarity(a, fingerprint(paint(login(0, [31, 136, 61]))));
  assert.ok(recoloured > 0.6 && recoloured < 0.95, String(recoloured));
  const dark = paint([{ x: 20, y: 236, w: 330, h: 2, color: WHITE }, { x: 20, y: 165, w: 80, h: 18, color: WHITE }], [20, 20, 20]);
  assert.ok(similarity(a, fingerprint(dark)) < 0.3);
});

test('encode and decode', () => {
  const a = fingerprint(paint(login()));
  assert.deepEqual(decode(encode(a)), a);
  // References of version 0.1.0 were hex hashes in another field.
  for (const old of [undefined, '', 'ffff', '%%%']) assert.equal(decode(old), null);
});

test('the parts are compared on their own, and the shape ignores colours', () => {
  const a = fingerprint(paint(login()));
  // The same form under another logo and title.
  const other = fingerprint(paint([{ x: 150, y: 40, w: 60, h: 60, color: [31, 136, 61] }, ...login().slice(4)]));
  assert.ok(weakestPart(a, a) > 0.999);
  assert.ok(weakestPart(a, other) < 0.2, String(weakestPart(a, other)));
  assert.ok(similarity(a, other) > weakestPart(a, other) + 0.4);

  const dark = fingerprint(paint(login().map((r) => ({ ...r, color: r.color.map((c) => 255 - c) as Color })), [0, 0, 0]));
  assert.ok(similarity(a, dark) < 0.1);
  assert.ok(similarity(shapeOf(a), shapeOf(dark)) > 0.95);
});
