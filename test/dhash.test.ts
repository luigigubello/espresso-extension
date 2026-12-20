import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestVisualMatch } from '../src/background/screenshot.ts';
import { compareHashSets, dhash, hammingHex, hashScreenshot, resizeGray, similarity } from '../src/shared/dhash.ts';
import type { ProtectedService } from '../src/shared/types.ts';

/** Synthetic "login page": light background with a dark centred card. */
function page(w: number, h: number, cardShift = 0, noise = 0): Float32Array {
  const g = new Float32Array(w * h);
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inCard = x > w * 0.35 + cardShift && x < w * 0.65 + cardShift && y > h * 0.2 && y < h * 0.7;
      const inButton = inCard && y > h * 0.55 && y < h * 0.62;
      g[y * w + x] = (inButton ? 40 : inCard ? 250 : 120 + (x / w) * 60) + (rnd() - 0.5) * noise;
    }
  }
  return g;
}

test('hamming distance on hex strings', () => {
  assert.equal(hammingHex('ff', '00'), 8);
  assert.equal(hammingHex('a5', 'a5'), 0);
  assert.equal(similarity('ffff', 'ffff'), 1);
});

test('resize keeps the mean of a uniform image', () => {
  const src = new Float32Array(100).fill(7);
  assert.ok(resizeGray(src, 10, 10, 3, 3).every((v) => Math.abs(v - 7) < 1e-6));
});

test('dhash has 256 bits by default', () => {
  assert.equal(dhash(page(192, 108), 192, 108).length, 64);
});

test('the same page at another resolution or with noise still matches', () => {
  const a = hashScreenshot(page(192, 108), 192, 108);
  const b = hashScreenshot(page(160, 90, 0, 6), 160, 90);
  assert.ok(compareHashSets(a, b) > 0.88, String(compareHashSets(a, b)));
});

test('a different layout does not match', () => {
  const a = hashScreenshot(page(192, 108), 192, 108);
  const other = new Float32Array(192 * 108).map((_, i) => ((i % 192) < 96 ? 30 : 230) + Math.floor(i / 192));
  assert.ok(compareHashSets(a, hashScreenshot(other, 192, 108)) < 0.75);
});

test('bestVisualMatch returns the closest service above the threshold', () => {
  const ref = hashScreenshot(page(192, 108), 192, 108);
  const svc: ProtectedService = {
    id: 'ms', name: 'Microsoft', legitDomains: [], brandKeywords: [], assetHosts: [], builtin: true,
    references: [{ id: 'r', hashes: ref, capturedAt: 0, sourceUrl: '', viewport: { width: 1, height: 1 } }],
  };
  const m = bestVisualMatch(hashScreenshot(page(192, 108, 0, 4), 192, 108), [svc], 0.88);
  assert.equal(m?.serviceId, 'ms');
  assert.equal(bestVisualMatch(hashScreenshot(page(192, 108, 0, 4), 192, 108), [svc], 1.01), null);
});
