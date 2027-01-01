import assert from 'node:assert/strict';
import { test } from 'node:test';
import net from '../model/logo-net.json' with { type: 'json' };
import { DEFAULT_SETTINGS } from '../src/shared/defaults.ts';
import { GRID_H, GRID_W } from '../src/shared/fingerprint.ts';
import { decodeLogo } from '../src/shared/logo.ts';
import { embedLogo, isTexture, sameLogo } from '../src/shared/logo-net.ts';
import { builtinReferences, DEFAULT_SERVICES } from '../src/shared/services.ts';
import { bestVisualMatch } from '../src/shared/visual.ts';

const CELLS = 24 * 24;
const logos = DEFAULT_SERVICES.flatMap((s) => builtinReferences(s).flatMap((r) => decodeLogo(r.logo) ?? []).map((logo) => ({ id: s.id, logo })));
const find = (marks: Int8Array[]) => bestVisualMatch([{ print: new Int8Array(GRID_W * GRID_H * 3), marks }], DEFAULT_SERVICES, DEFAULT_SETTINGS.visualThreshold);

/** The two channels of the colours exchanged, and weaker: another logo for logo.ts. */
const recolour = (logo: Int8Array) => logo.map((v, i) => (i < CELLS ? v : Math.round(logo[i < 2 * CELLS ? i + CELLS : i - CELLS]! / 2)));

/** Shapes that are not the logo of a service. */
const shape = (inside: (x: number, y: number) => boolean) =>
  Int8Array.from({ length: CELLS * 3 }, (_, i) => (i < CELLS && inside((i % 24) - 11.5, Math.floor(i / 24) - 11.5) ? -90 : 0));

test('the network gives the same numbers here and where it was trained', () => {
  for (const { print, numbers } of net.samples) {
    const mine = embedLogo(Int8Array.from(print));
    assert.equal(mine.length, numbers.length);
    for (const [i, v] of numbers.entries()) assert.ok(Math.abs(v - mine[i]!) < 1e-3, `${i}: ${v} ${mine[i]}`);
  }
});

test('a logo with other colours is recognised, as altered', () => {
  const matches = logos.map(({ id, logo }) => ({ id, match: find([recolour(logo)]) }));
  const found = matches.filter(({ id, match }) => match?.serviceId === id && match.logo);
  // Exchanging the colours is a hard change: most are enough.
  assert.ok(found.length > logos.length / 2, `${found.length} of ${logos.length}`);
  assert.ok(found.some(({ match }) => match?.logo === 'altered'));
});

test('other shapes, and the logos of other services, are not', () => {
  const shapes = [
    shape((x, y) => Math.hypot(x, y) < 10),
    shape((x, y) => Math.abs(x) < 10 && Math.abs(y) < 10),
    shape((x, y) => Math.abs(Math.hypot(x, y) - 9) < 1.5),
    shape((x, y) => Math.abs(y) < 2 && Math.abs(x) < 11),
    shape((x, y) => Math.abs(x) < 2 || Math.abs(y) < 2),
    new Int8Array(CELLS * 3),
  ];
  for (const s of shapes) assert.equal(find([s]), null);
  for (const a of logos) {
    for (const b of logos) {
      if (a.id !== b.id) assert.ok(!sameLogo(embedLogo(a.logo), embedLogo(b.logo)), `${a.id} ${b.id}`);
    }
  }
});

test('a known look-alike is not taken for the service, but can be a service too', () => {
  assert.ok(net.lookalikes.length);
  const google = logos.filter((l) => l.id === 'google').map((l) => embedLogo(l.logo));
  for (const { name, numbers } of net.lookalikes) {
    const other = Float32Array.from(numbers);
    for (const g of google) assert.ok(!sameLogo(other, g) && sameLogo(g, g), name);
    assert.ok(sameLogo(other, other), name);
  }
});

test('a photo saved as a logo is not compared by the network', () => {
  let n = 7;
  const noise = () => Int8Array.from({ length: CELLS * 3 }, () => ((n = (n * 48271) % 2147483647) % 5 ? 0 : (n % 201) - 100));
  const [a, b] = [embedLogo(noise()), embedLogo(noise())];
  assert.ok(isTexture(a) && isTexture(b) && !sameLogo(a, b));
  for (const { id, logo } of logos) assert.ok(!isTexture(embedLogo(logo)), id);
});

test('a page full of marks does not keep the browser busy', () => {
  const start = performance.now();
  find(Array.from({ length: 5000 }, (_, i) => shape((x, y) => x * (i % 7) > y)));
  assert.ok(performance.now() - start < 10_000);
});
