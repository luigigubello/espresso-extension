import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addService, BUILTIN_SERVICES, DEFAULT_SERVICES, findServices, parseLoginUrl, serviceToLearn, withBuiltins } from '../src/shared/services.ts';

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
    [' Tea  bank', 'login.kit.example', 'kit.example'],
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
  const microsoft = { ...structuredClone(DEFAULT_SERVICES.find((s) => s.id === 'microsoft')!), legitDomains: ['login.microsoftonline.com', 'sso.example.com'] };
  const custom = (name: string, host: string) => ({ id: `id-${name}`, name, legitDomains: [host], brandKeywords: [], assetHosts: [], references: [{ id: host }] as never, builtin: false });
  const all = withBuiltins([microsoft, custom('Bank', 'login.bank.example'), custom('google', 'accounts.google.com')]);
  assert.deepEqual(all.map((s) => s.name), [...DEFAULT_SERVICES.map((s) => s.name), 'Bank']);
  assert.deepEqual(all.find((s) => s.id === 'microsoft')!.legitDomains, ['login.microsoftonline.com', 'sso.example.com']);
  const google = all.find((s) => s.id === 'google')!;
  assert.equal(google.builtin, true);
  assert.deepEqual(google.legitDomains, ['accounts.google.com']);
  assert.equal(google.references.length, 1, 'what the user had learned');
  assert.deepEqual(withBuiltins(all), all);
});

const without = (...removedServices: string[]) => ({ removedServices, communityServices: [] });

test('a built-in service that the user removed stays away until they want it back', () => {
  const services = withBuiltins(DEFAULT_SERVICES, without('google', 'unknown'));
  assert.equal(services.length, DEFAULT_SERVICES.length - 1);
  assert.equal(services.some((s) => s.id === 'google'), false);
  // A service of the user with that name is theirs, and is not touched.
  const own = addService(services, 'Google', ['login.company.example']);
  assert.deepEqual(withBuiltins(services, without('google')).at(-1), own);
  assert.deepEqual(withBuiltins([]).map((s) => s.id), DEFAULT_SERVICES.map((s) => s.id));
  assert.deepEqual(withBuiltins([], without(...DEFAULT_SERVICES.map((s) => s.id))), []);
});

test('an update of a built-in service reaches the user, without losing their changes', () => {
  const current = DEFAULT_SERVICES.find((s) => s.id === 'netflix')!;
  // Saved by an older version, which had a wrong address and missed a right one.
  const old = {
    ...structuredClone(current),
    legitDomains: ['wrong.example', 'sso.example.com'],
    brandKeywords: ['netflix', 'my series'],
    shipped: { legitDomains: ['wrong.example'], brandKeywords: ['netflix', 'removed by the user'] },
    references: [{ id: 'mine' }] as never,
  };
  const updated = withBuiltins([old]).find((s) => s.id === 'netflix')!;
  assert.deepEqual(updated.legitDomains, ['www.netflix.com', 'sso.example.com']);
  assert.deepEqual(updated.brandKeywords, ['netflix', 'my series']);
  assert.equal(updated.references.length, 1);
  assert.deepEqual(updated.shipped, { legitDomains: current.legitDomains, brandKeywords: current.brandKeywords });
  // What the user takes away does not come back.
  const without = { ...updated, legitDomains: ['sso.example.com'] };
  assert.deepEqual(withBuiltins([without]).find((s) => s.id === 'netflix')!.legitDomains, ['sso.example.com']);
});

test('a service that is no longer built in goes away', () => {
  const gone = { ...structuredClone(DEFAULT_SERVICES[0]!), id: 'gone', name: 'Gone' };
  assert.equal(withBuiltins([gone]).some((s) => s.id === 'gone'), false);
});

test('a service of the community is off until the user adds it', () => {
  const [first, second] = structuredClone(BUILTIN_SERVICES);
  const all = [first!, second!];
  const known = { [first!.id]: { community: false }, [second!.id]: { community: true } };
  const ids = (stored: typeof all, communityServices: string[], where: Record<string, { community: boolean }> = known) =>
    withBuiltins(stored, { removedServices: [], communityServices }, all, where).map((s) => s.id);
  assert.deepEqual(ids([], []), [first!.id]);
  assert.deepEqual(ids([], [second!.id, 'gone']), [first!.id, second!.id]);
  assert.deepEqual(ids(all, []), [first!.id], 'turned off again');
  // It moves to official/.
  assert.deepEqual(ids([], [], { ...known, [second!.id]: { community: false } }), [first!.id, second!.id]);
});

test('the search looks at names, addresses and keywords', () => {
  const names = (query: string) => findServices(query).map((s) => s.name);
  assert.equal(names('').length, BUILTIN_SERVICES.length);
  assert.deepEqual(names(' NETflix '), ['Netflix']);
  assert.deepEqual(names('microsoftonline.com'), ['Microsoft']);
  assert.deepEqual(names('login onedrive'), ['Microsoft']);
  assert.deepEqual(names('nètflix'), ['Netflix']);
  assert.deepEqual(names('netflix spotify'), []);
});
