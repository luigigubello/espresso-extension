import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromRdap, fromWhois, worries, type Registration } from '../scripts/domains.ts';

const NOW = Date.UTC(2027, 0, 1);
const fine: Registration = { found: true, createdAt: Date.UTC(1999, 0, 1), expiresAt: Date.UTC(2027, 5, 1), status: ['ok'] };

test('reads RDAP', () => {
  const events = [{ eventAction: 'registration', eventDate: '1997-11-11T05:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-11-10T05:00:00Z' }];
  assert.deepEqual(fromRdap({ status: ['client delete prohibited', 'pending delete'], events }), {
    found: true,
    createdAt: Date.UTC(1997, 10, 11),
    expiresAt: Date.UTC(2027, 10, 10),
    status: ['clientdeleteprohibited', 'pendingdelete'],
  });
  assert.deepEqual(fromRdap({}), { found: true, createdAt: null, expiresAt: null, status: [] });
});

test('reads the WHOIS of registries without RDAP', () => {
  const it = 'Domain:             teabank.it\nStatus:             ok\nCreated:            1996-01-29 00:00:00\nExpire Date:        2027-08-05\n\nRegistrant\n  Created:          2020-03-03 10:00:00';
  assert.deepEqual(fromWhois(it), { found: true, createdAt: Date.UTC(1996, 0, 29), expiresAt: Date.UTC(2027, 7, 5), status: ['ok'] });
  const io = 'Creation Date: 2013-03-08T19:12:48Z\r\nRegistry Expiry Date: 2027-03-08T19:12:48Z\r\nDomain Status: clientHold https://icann.org/epp#clientHold\r\n';
  assert.deepEqual(fromWhois(io), { found: true, createdAt: Date.UTC(2013, 2, 8), expiresAt: Date.UTC(2027, 2, 8), status: ['clienthold'] });
  assert.equal(fromWhois('Domain: teabank.it\nStatus: AVAILABLE')?.found, false);
  assert.equal(fromWhois('Domain not found.\n>>> Last update <<<')?.found, false);
  assert.equal(fromWhois('% Too many requests, try again later'), null);
  assert.equal(fromWhois(''), null);
});

test('worries about a domain that is lost, expiring or new, not about the others', () => {
  assert.deepEqual(worries(fine, NOW), []);
  assert.deepEqual(worries({ ...fine, createdAt: null, expiresAt: null, status: ['clienttransferprohibited', 'serverdeleteprohibited'] }, NOW), []);
  assert.match(worries({ ...fine, found: false }, NOW).join(), /not registered/);
  assert.match(worries({ ...fine, status: ['redemptionperiod'] }, NOW).join(), /redemptionperiod/);
  assert.match(worries({ ...fine, status: ['pendingdelete/redemptionperiod'] }, NOW).join(), /pendingdelete/);
  assert.match(worries({ ...fine, expiresAt: Date.UTC(2026, 11, 20) }, NOW).join(), /expired on 2026-12-20/);
  assert.match(worries({ ...fine, createdAt: Date.UTC(2026, 10, 1) }, NOW).join(), /registered on 2026-11-01/);
});
