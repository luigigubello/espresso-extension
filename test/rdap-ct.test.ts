import assert from 'node:assert/strict';
import { test } from 'node:test';
import { earliestCertSpotter, earliestCrtSh } from '../src/background/ct.ts';
import { findRdapServer, parseRdapDomain } from '../src/background/rdap.ts';

const bootstrap = {
  services: [
    [['com', 'net'], ['https://rdap.verisign.com/com/v1/']],
    [['it'], ['http://rdap.nic.it/', 'https://rdap.nic.it']],
    [['co.uk'], ['https://rdap.example/uk/']],
  ] as Array<[string[], string[]]>,
};

test('findRdapServer picks the https URL of the right TLD', () => {
  assert.equal(findRdapServer(bootstrap, 'example.com'), 'https://rdap.verisign.com/com/v1/');
  assert.equal(findRdapServer(bootstrap, 'esempio.it'), 'https://rdap.nic.it/');
  assert.equal(findRdapServer(bootstrap, 'example.co.uk'), 'https://rdap.example/uk/');
  assert.equal(findRdapServer(bootstrap, 'example.zz'), null);
});

test('parseRdapDomain extracts registration date and registrar', () => {
  const r = parseRdapDomain({
    events: [
      { eventAction: 'expiration', eventDate: '2027-01-01T00:00:00Z' },
      { eventAction: 'registration', eventDate: '2026-12-18T10:00:00Z' },
    ],
    entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'NameCheap, Inc.']]] }],
  });
  assert.equal(r.createdAt, Date.parse('2026-12-18T10:00:00Z'));
  assert.equal(r.registrar, 'NameCheap, Inc.');
  assert.deepEqual(parseRdapDomain({}), { createdAt: null, registrar: null });
});

test('earliest certificate from crt.sh and Cert Spotter', () => {
  assert.equal(
    earliestCrtSh([{ not_before: '2025-03-01T00:00:00' }, { not_before: '2024-01-02T03:04:05' }]),
    Date.parse('2024-01-02T03:04:05Z'),
  );
  assert.equal(earliestCrtSh([]), null);
  assert.equal(
    earliestCertSpotter([{ not_before: '2026-12-01T00:00:00Z' }, { not_before: '2026-11-01T00:00:00Z' }]),
    Date.parse('2026-11-01T00:00:00Z'),
  );
});
