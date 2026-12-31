import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SERVICES, LOGIN_PAGES } from '../src/shared/defaults.ts';
import { hostnameOf, matchesAny } from '../src/shared/hostname.ts';
import { addService, parseLoginUrl, serviceToLearn, withBuiltins } from '../src/shared/services.ts';

test('parseLoginUrl accepts addresses with or without https', () => {
  assert.equal(parseLoginUrl(' https://login.example.com/a '), 'https://login.example.com/a');
  assert.equal(parseLoginUrl('login.example.com'), 'https://login.example.com/');
  for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'two words', 'two%20words']) assert.equal(parseLoginUrl(bad), null, bad);
});

test('a page is learned for the service that it belongs to, whatever name it is given', () => {
  const services = structuredClone(DEFAULT_SERVICES);
  assert.equal(serviceToLearn(services, 'My company', 'login.microsoftonline.com', 'microsoftonline.com').id, 'microsoft');
  const bank = serviceToLearn(services, ' Tea Bank ', 'login.teabank.example', 'teabank.example');
  assert.equal(bank.name, 'Tea Bank');
  bank.legitDomains.push('login.teabank.example');
  assert.equal(serviceToLearn(services, 'tea bank', 'business.teabank.example', 'teabank.example'), bank, 'another login of the same site');
  assert.equal(services.length, DEFAULT_SERVICES.length + 1);
});

test('a name does not make a page official for a service that exists', () => {
  const services = structuredClone(DEFAULT_SERVICES);
  addService(services, 'Tea Bank', ['login.teabank.example']);
  const before = structuredClone(services);
  for (const [name, host, site] of [
    ['microsoft', 'login.kit.example', 'kit.example'],
    ['Google', 'sites.google.com', 'google.com'], // people publish pages there
    ['Tea Bank', 'teabank.kit.example', 'kit.example'],
    ['Tea Bank', '192.0.2.1', '2.1'],
  ] as const) {
    assert.throws(() => serviceToLearn(services, name, host, site), /not a known login address/, `${name} on ${host}`);
  }
  assert.deepEqual(services, before);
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

test('a built-in service that the user removed stays away until they want it back', () => {
  const services = withBuiltins(DEFAULT_SERVICES, ['google', 'unknown']);
  assert.equal(services.length, DEFAULT_SERVICES.length - 1);
  assert.equal(services.some((s) => s.id === 'google'), false);
  // A service of the user with that name is theirs, and is not touched.
  const own = addService(services, 'Google', ['login.company.example']);
  assert.deepEqual(withBuiltins(services, ['google']).at(-1), own);
  assert.deepEqual(withBuiltins([], []).map((s) => s.id), DEFAULT_SERVICES.map((s) => s.id));
  assert.deepEqual(withBuiltins([], DEFAULT_SERVICES.map((s) => s.id)), []);
});

test('every built-in service has a login page, on one of its hosts', () => {
  assert.deepEqual(Object.keys(LOGIN_PAGES).sort(), DEFAULT_SERVICES.map((s) => s.id).sort());
  for (const s of DEFAULT_SERVICES) assert.ok(matchesAny(hostnameOf(LOGIN_PAGES[s.id]!)!, s.legitDomains), s.id);
});
