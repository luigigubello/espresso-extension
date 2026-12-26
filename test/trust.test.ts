import assert from 'node:assert/strict';
import { test } from 'node:test';
import { warningTexts } from '../src/shared/i18n.ts';
import { readTrustedSites, trustedSite } from '../src/shared/trust.ts';
import type { Verdict } from '../src/shared/types.ts';

const verdict: Verdict = {
  url: 'https://a.example/login?user=me',
  hostname: 'a.example',
  level: 'dangerous',
  score: 80,
  findings: [{ id: 'visual.match', severity: 'critical', weight: 70, plain: 'Looks like X.', message: 'details' }],
  analyzedAt: 0,
  falsePositive: false,
  frameHost: null,
  pending: false,
  texts: warningTexts(),
};

test('a trusted site remembers why there was a warning, not the address', () => {
  const site = trustedSite('A.example', verdict, 5);
  assert.deepEqual(site, { key: 'a.example', trustedAt: 5, score: 80, findings: [{ id: 'visual.match', weight: 70, plain: 'Looks like X.' }] });
  assert.deepEqual(readTrustedSites(JSON.parse(JSON.stringify([site]))), [site]);
  assert.deepEqual(trustedSite('b.example', null, 5), { key: 'b.example', trustedAt: 5, score: null, findings: [] });
});

test('lists of plain names from older versions still work', () => {
  assert.deepEqual(readTrustedSites(['b.example', 'a.example', 'b.example']).map((s) => s.key), ['a.example', 'b.example']);
});

test('broken entries of a backup are dropped', () => {
  assert.deepEqual(readTrustedSites('x'), []);
  assert.deepEqual(readTrustedSites([null, 3, {}, { key: '' }, { key: 'a.example', trustedAt: 'x', score: {}, findings: [null, { id: 1 }, { id: 'y', weight: 1, plain: {} }] }]), [
    { key: 'a.example', trustedAt: null, score: null, findings: [] },
  ]);
});
