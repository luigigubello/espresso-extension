import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLookalike, isLocalAddress, matchesDomain, withinOneEdit } from '../src/shared/hostname.ts';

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

test('the addresses of a home network are told from the public ones', () => {
  for (const host of ['10.0.0.138', '127.0.0.1', '169.254.1.1', '172.16.0.1', '172.31.255.1', '192.168.1.1', '[::1]', '[fd12:3456::1]', '[fe80::1]']) {
    assert.ok(isLocalAddress(host), host);
  }
  for (const host of ['8.8.8.8', '100.1.2.3', '172.15.0.1', '172.32.0.1', '192.169.1.1', '110.0.0.1', '[2001:db8::1]', '[::1:2]', '10.0.0.1.example.com', 'fd12.example.com']) {
    assert.ok(!isLocalAddress(host), host);
  }
});
