import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SERVICES } from '../src/shared/defaults.ts';
import { addService, parseLoginUrl } from '../src/shared/services.ts';

test('parseLoginUrl accepts addresses with or without https', () => {
  assert.equal(parseLoginUrl(' https://login.example.com/a '), 'https://login.example.com/a');
  assert.equal(parseLoginUrl('login.example.com'), 'https://login.example.com/');
  for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'two words']) assert.equal(parseLoginUrl(bad), null, bad);
});

test('addService creates a service once and then only adds hosts', () => {
  const services = structuredClone(DEFAULT_SERVICES);
  const first = addService(services, ' Tea Bank ', ['Login.TeaBank.example', '']);
  assert.equal(addService(services, 'tea bank', ['m.teabank.example']), first);
  assert.equal(services.length, DEFAULT_SERVICES.length + 1);
  assert.deepEqual(first.legitDomains, ['login.teabank.example', 'm.teabank.example']);
  assert.equal(first.builtin, false);
  assert.throws(() => addService(services, '  ', []));
});
