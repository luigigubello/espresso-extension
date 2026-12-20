// RDAP (RFC 9082/9083) lookups, using the IANA bootstrap registry (RFC 9224)
// to find the server responsible for each TLD.

import { fetchJson, HttpError } from './net.ts';

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const BOOTSTRAP_TTL = 7 * 24 * 60 * 60 * 1000;

interface Bootstrap {
  services: Array<[string[], string[]]>;
}

export interface RdapEntity {
  roles?: string[];
  vcardArray?: [string, Array<[string, unknown, string, unknown]>];
  entities?: RdapEntity[];
}

export interface RdapDomain {
  ldhName?: string;
  events?: Array<{ eventAction: string; eventDate: string }>;
  entities?: RdapEntity[];
}

export type RdapResult =
  | { status: 'ok'; createdAt: number | null; registrar: string | null }
  | { status: 'unsupported-tld' | 'not-found' | 'error'; createdAt: null; registrar: null };

/** Picks the most specific bootstrap entry for a domain. */
export function findRdapServer(bootstrap: Bootstrap, domain: string): string | null {
  const labels = domain.toLowerCase().split('.');
  for (let i = 0; i < labels.length; i++) {
    const suffix = labels.slice(i).join('.');
    for (const [tlds, urls] of bootstrap.services) {
      if (tlds.includes(suffix)) {
        const url = urls.find((u) => u.startsWith('https://')) ?? null;
        if (url) return url.endsWith('/') ? url : `${url}/`;
      }
    }
  }
  return null;
}

export function parseRdapDomain(json: RdapDomain): { createdAt: number | null; registrar: string | null } {
  const reg = json.events?.find((e) => e.eventAction === 'registration');
  const createdAt = reg ? Date.parse(reg.eventDate) : NaN;
  const registrarEntity = json.entities?.find((e) => e.roles?.includes('registrar'));
  const fn = registrarEntity?.vcardArray?.[1]?.find((p) => p[0] === 'fn');
  return {
    createdAt: Number.isFinite(createdAt) ? createdAt : null,
    registrar: typeof fn?.[3] === 'string' ? fn[3] : null,
  };
}

let bootstrapMemo: { data: Bootstrap; at: number } | null = null;

async function getBootstrap(): Promise<Bootstrap> {
  const now = Date.now();
  if (bootstrapMemo && now - bootstrapMemo.at < BOOTSTRAP_TTL) return bootstrapMemo.data;
  const stored = (await chrome.storage.local.get('rdapBootstrap')).rdapBootstrap as
    | { data: Bootstrap; at: number }
    | undefined;
  if (stored && now - stored.at < BOOTSTRAP_TTL) {
    bootstrapMemo = stored;
    return stored.data;
  }
  const data = await fetchJson<Bootstrap>(BOOTSTRAP_URL);
  bootstrapMemo = { data, at: now };
  await chrome.storage.local.set({ rdapBootstrap: bootstrapMemo });
  return data;
}

export async function rdapLookup(domain: string): Promise<RdapResult> {
  try {
    const server = findRdapServer(await getBootstrap(), domain);
    if (!server) return { status: 'unsupported-tld', createdAt: null, registrar: null };
    const json = await fetchJson<RdapDomain>(`${server}domain/${encodeURIComponent(domain)}`);
    return { status: 'ok', ...parseRdapDomain(json) };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return { status: 'not-found', createdAt: null, registrar: null };
    return { status: 'error', createdAt: null, registrar: null };
  }
}
