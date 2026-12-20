import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lookup, parsePsl } from '../src/shared/psl.ts';

const rules = parsePsl(readFileSync(new URL('../data/public_suffix_list.dat', import.meta.url), 'utf8'));

test('registrable domain for ordinary hosts', () => {
  assert.equal(lookup(rules, 'www.example.com').registrableDomain, 'example.com');
  assert.equal(lookup(rules, 'a.b.example.co.uk').registrableDomain, 'example.co.uk');
  assert.equal(lookup(rules, 'www.comune.pordenone.pn.it').registrableDomain, 'pordenone.pn.it');
  assert.equal(lookup(rules, 'com').registrableDomain, null);
});

test('private suffixes identify shared hosting platforms', () => {
  const r = lookup(rules, 'login-microsoft.pages.dev');
  assert.equal(r.privateSuffix, 'pages.dev');
  assert.equal(r.registrableDomain, 'login-microsoft.pages.dev');
  assert.equal(lookup(rules, 'evil.github.io').privateSuffix, 'github.io');
  assert.equal(lookup(rules, 'www.example.com').privateSuffix, null);
});

test('wildcard and exception rules', () => {
  const mini = parsePsl('ck\n*.ck\n!www.ck\n');
  assert.equal(lookup(mini, 'foo.bar.ck').registrableDomain, 'foo.bar.ck');
  assert.equal(lookup(mini, 'www.ck').registrableDomain, 'www.ck');
});
