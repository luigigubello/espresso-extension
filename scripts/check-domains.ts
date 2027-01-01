// Asks the registries about the domain of every service in services/, and the DNS
// about every host. Usage: node scripts/check-domains.ts
// Needs the network: a daily workflow runs it (.github/workflows/domains.yml).

import { resolve } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { findRdapServer } from '../src/background/rdap.ts';
import { SERVICES } from '../src/shared/builtin-services.ts';
import { lookup, parsePsl } from '../src/shared/psl.ts';
import { fromRdap, fromWhois, worries, type Registration } from './domains.ts';

const TIMEOUT = 10_000;
const AT_ONCE = 4; // few: registries limit the requests

const psl = parsePsl(readFileSync(new URL('../data/public_suffix_list.dat', import.meta.url), 'utf8'));
const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { accept: 'application/rdap+json, application/json' } });
const bootstrap = await (await get('https://data.iana.org/rdap/dns.json')).json();

function whois(server: string, question: string): Promise<string> {
  return new Promise((done, failed) => {
    let text = '';
    const socket = connect({ host: server, port: 43 }, () => socket.write(`${question}\r\n`));
    socket.setTimeout(TIMEOUT, () => socket.destroy(new Error('timeout')));
    socket.setEncoding('utf8').on('data', (chunk) => (text += chunk).length > 100_000 && socket.destroy(new Error('too long')));
    socket.on('error', failed).on('close', () => done(text));
  });
}

/** Null if the registry does not publish anything useful. */
async function ask(domain: string): Promise<Registration | null> {
  const server = findRdapServer(bootstrap, domain);
  if (server) {
    const res = await get(`${server}domain/${domain}`);
    if (res.status === 404) return { found: false, createdAt: null, expiresAt: null, status: [] };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return fromRdap(await res.json());
  }
  const tld = domain.split('.').at(-1)!;
  const registry = /^whois:\s*(\S+)/m.exec(await whois('whois.iana.org', tld))?.[1];
  return registry ? fromWhois(await whois(registry, domain)) : null;
}

/** Once more after a while: one failed answer means nothing. */
async function twice<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch {
    await new Promise((r) => setTimeout(r, 3000));
    return task();
  }
}

const domains = new Map<string, string[]>();
for (const { legitDomains } of Object.values(SERVICES)) {
  for (const host of legitDomains) {
    const domain = lookup(psl, host).registrableDomain ?? host;
    domains.set(domain, [...(domains.get(domain) ?? []), host]);
  }
}

const bad: string[] = [];
const unknown: string[] = [];

async function check(domain: string, hosts: readonly string[]): Promise<void> {
  try {
    const registration = await twice(() => ask(domain));
    if (!registration) unknown.push(`${domain}: its registry does not say`);
    else {
      bad.push(...worries(registration, Date.now()).map((w) => `${domain}: ${w}`));
      if (registration.found && registration.createdAt === null) unknown.push(`${domain}: its registry does not give the date of registration`);
    }
  } catch (e) {
    unknown.push(`${domain}: no answer (${e instanceof Error ? e.message : e})`);
  }
  for (const host of hosts) {
    // A host that is gone may point to a service where anyone can take its place.
    const gone = await twice(() => resolve(host)).then(() => false, (e: { code?: string }) => e.code === 'ENOTFOUND');
    if (gone) bad.push(`${host}: it no longer exists in the DNS`);
  }
}

const queue = [...domains];
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await check(...next);
}));

console.log(`${domains.size} domains of ${Object.keys(SERVICES).length} services`);
if (unknown.length) console.log(`\n⚠️ Not checked, look at them by hand from time to time:\n${unknown.sort().map((l) => `- ${l}`).join('\n')}`);
if (bad.length) {
  console.log(`\n❌ Check these now. If the domain has a new owner, take it out of services/ and publish a release:\n${bad.sort().map((l) => `- ${l}`).join('\n')}`);
  process.exit(1);
}
console.log(`\n✓ Nothing to worry about${unknown.length ? ' in the others' : ''}`);
