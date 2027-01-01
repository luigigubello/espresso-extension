import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/shared/defaults.ts';
import { builtinReferences, DEFAULT_SERVICES } from '../src/shared/services.ts';
import { decode, encode, GRID_H, GRID_W } from '../src/shared/fingerprint.ts';
import { decodeLogo } from '../src/shared/logo.ts';
import type { ProtectedService } from '../src/shared/types.ts';
import { bestVisualMatch, closestService, serviceSimilarity, type Look } from '../src/shared/visual.ts';

const CELLS = GRID_W * GRID_H;
const find = (look: Look, services: readonly ProtectedService[]) => bestVisualMatch([look], services, DEFAULT_SETTINGS.visualThreshold);

/** A made-up fingerprint: different numbers give different pages. */
function noise(length: number, seed: number): Int8Array {
  let n = seed;
  return Int8Array.from({ length }, () => ((n = (n * 48271) % 2147483647) % 5 ? 0 : (n % 201) - 100));
}

const print = noise(CELLS * 3, 7);
const logo = noise(24 * 24 * 3, 11);
const tea: ProtectedService = {
  id: 'tea',
  name: 'Tea',
  legitDomains: ['login.tea.test'],
  brandKeywords: [],
  assetHosts: [],
  references: [{ id: '1', print: encode(print), logo: encode(logo), capturedAt: 0, sourceUrl: '', viewport: { width: 1280, height: 800 } }],
  builtin: false,
};

test('every built-in service has references for desktop and phone, and its logo', () => {
  for (const service of DEFAULT_SERVICES) {
    const own = builtinReferences(service);
    assert.ok(own.some((r) => r.viewport.width >= 1000) && own.some((r) => r.viewport.width < 600), service.id);
    for (const r of own) {
      const match = find({ print: decode(r.print)!, marks: [] }, DEFAULT_SERVICES);
      assert.deepEqual([match?.serviceId, match?.look, match?.logo], [service.id, 'same', null]);
    }
    const logos = own.flatMap((r) => decodeLogo(r.logo) ?? []);
    assert.ok(logos.length, service.id);
    for (const mark of logos) {
      const match = find({ print: new Int8Array(CELLS * 3), marks: [noise(mark.length, 3), mark] }, DEFAULT_SERVICES);
      assert.deepEqual([match?.serviceId, match?.look, match?.logo], [service.id, null, 'same']);
    }
    assert.equal(serviceSimilarity(new Int8Array(CELLS * 3), service), 0);
  }
});

test('the same form under another logo is not the same page', () => {
  // The rows above the form become those of another page, but faint: the whole stays similar.
  const top = noise(CELLS * 3, 99);
  const other = print.map((v, i) => (Math.floor((i % CELLS) / GRID_W) < 20 ? Math.round(top[i]! / 4) : v));
  const loud = print.map((v, i) => (Math.floor((i % CELLS) / GRID_W) < 20 ? Math.round(v / 4) : v));
  const service = { ...tea, references: [{ ...tea.references[0]!, print: encode(loud) }] };
  assert.equal(find({ print: other, marks: [] }, [service])?.look, 'form');
  // With the logo of the service it is.
  const match = find({ print: other, marks: [logo] }, [service]);
  assert.deepEqual([match?.look, match?.logo], ['same', 'same']);
});

test('other colours, and pages that have nothing in common', () => {
  const negative = print.map((v) => -v);
  assert.equal(find({ print: negative, marks: [] }, [tea])?.look, 'recoloured');
  assert.equal(find({ print: noise(CELLS * 3, 1234), marks: [noise(logo.length, 5)] }, [tea]), null);
  assert.equal(bestVisualMatch([], [tea], 0.82), null);
});

test('references without a logo still work', () => {
  const { logo: _, ...old } = tea.references[0]!;
  const match = find({ print, marks: [logo] }, [{ ...tea, references: [old] }]);
  assert.deepEqual([match?.look, match?.logo], ['same', null]);
});

test('the closest service, for the calibration', () => {
  assert.equal(closestService(print, [...DEFAULT_SERVICES, tea])?.service, 'Tea');
  assert.equal(closestService(new Int8Array(CELLS * 3), DEFAULT_SERVICES), null);
});
