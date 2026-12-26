import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLookalike, matchesDomain, withinOneEdit } from '../src/shared/hostname.ts';

const BRANDS = ['microsoft', 'office 365', 'outlook', 'onedrive'];

test('findLookalike catches brand names, swapped characters and typos', () => {
  assert.equal(findLookalike('microsoft-login', BRANDS), 'microsoft');
  assert.equal(findLookalike('login.rnicrosoft', BRANDS), 'rnicrosoft');
  assert.equal(findLookalike('micros0ft', BRANDS), 'micros0ft');
  assert.equal(findLookalike('mircosoft', BRANDS), 'mircosoft');
  assert.equal(findLookalike('secure-office365', BRANDS), 'office365');
});

test('findLookalike leaves ordinary names and short brands alone', () => {
  assert.equal(findLookalike('www.example', BRANDS), null);
  assert.equal(findLookalike('microscopy-lab', BRANDS), null);
  assert.equal(findLookalike('looking-out', BRANDS), null);
  assert.equal(findLookalike('banner', ['ban', 'n8n']), null);
});

test('withinOneEdit', () => {
  assert.ok(withinOneEdit('abcd', 'abcd'));
  assert.ok(withinOneEdit('abcd', 'abd'));
  assert.ok(withinOneEdit('abcd', 'acbd'));
  assert.ok(withinOneEdit('abcd', 'abxd'));
  assert.ok(!withinOneEdit('abcd', 'badc'));
  assert.ok(!withinOneEdit('abcd', 'ab'));
});

test('matchesDomain does not match partial labels', () => {
  assert.ok(matchesDomain('login.example.com', 'example.com'));
  assert.ok(!matchesDomain('notexample.com', 'example.com'));
});
