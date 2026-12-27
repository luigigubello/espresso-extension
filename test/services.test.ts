import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SERVICES, LOGIN_PAGES } from '../src/shared/defaults.ts';
import { hostnameOf, matchesAny } from '../src/shared/hostname.ts';
import { addService, parseLoginUrl, serviceNameFor, withBuiltins } from '../src/shared/services.ts';

test('parseLoginUrl accepts addresses with or without https', () => {
  assert.equal(parseLoginUrl(' https://login.example.com/a '), 'https://login.example.com/a');
  assert.equal(parseLoginUrl('login.example.com'), 'https://login.example.com/');
  for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'two words', 'two%20words']) assert.equal(parseLoginUrl(bad), null, bad);
});

test('serviceNameFor drops the suffix', () => {
  assert.equal(serviceNameFor('google.com', 'com'), 'Google');
  assert.equal(serviceNameFor('example.co.uk', 'co.uk'), 'Example');
  assert.equal(serviceNameFor('localhost', 'localhost'), 'Localhost');
});

test('a very short name is not used as a keyword', () => {
  assert.deepEqual(addService([], 'X', ['x.example']).brandKeywords, []);
  assert.deepEqual(addService([], 'Poste', ['poste.example']).brandKeywords, ['poste']);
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

test('an update brings the new built-in services and keeps what the user has', () => {
  const microsoft = { ...structuredClone(DEFAULT_SERVICES[0]!), legitDomains: ['login.microsoftonline.com', 'sso.example.com'] };
  const custom = (name: string, host: string) => ({ id: `id-${name}`, name, legitDomains: [host], brandKeywords: [], assetHosts: [], references: [{ id: host }] as never, builtin: false });
  const all = withBuiltins([microsoft, custom('Bank', 'login.bank.example'), custom('google', 'accounts.google.com')]);
  assert.deepEqual(all.map((s) => s.name), [...DEFAULT_SERVICES.map((s) => s.name), 'Bank']);
  assert.deepEqual(all[0], microsoft);
  const google = all.find((s) => s.id === 'google')!;
  assert.equal(google.builtin, true);
  assert.deepEqual(google.legitDomains, ['accounts.google.com']);
  assert.equal(google.references.length, 1, 'what the user had learned');
  assert.deepEqual(withBuiltins(all), all);
});

test('every built-in service has a login page, on one of its hosts', () => {
  assert.deepEqual(Object.keys(LOGIN_PAGES).sort(), DEFAULT_SERVICES.map((s) => s.id).sort());
  for (const s of DEFAULT_SERVICES) assert.ok(matchesAny(hostnameOf(LOGIN_PAGES[s.id]!)!, s.legitDomains), s.id);
});
