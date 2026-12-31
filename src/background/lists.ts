// The Public Suffix List and the most popular sites (Tranco), downloaded from their
// own sites once a week. They are searched here: asking a server would tell it which
// sites the user visits. A copy of the first and a few popular sites ship with the
// extension, for the time before the first download.

import bundledPsl from '../../data/public_suffix_list.dat';
import { BUILTIN_ALLOWLIST } from '../shared/defaults.ts';
import { t } from '../shared/i18n.ts';
import { lookup, parsePsl, type PslRules, type SuffixResult } from '../shared/psl.ts';
import { getSettings } from '../shared/storage.ts';
import { firstLines } from '../shared/zip.ts';
import { fetchText, fetchWithTimeout } from './net.ts';

const POPULAR_SITES = 100_000;
const DAY = 24 * 60 * 60 * 1000;
const TIMEOUT = 60_000;

/** Each download checks what it got and throws rather than replacing a good list with a bad one. */
const DOWNLOADS = {
  psl: async () => {
    const text = await fetchText('https://publicsuffix.org/list/public_suffix_list.dat', TIMEOUT);
    if (!text.includes('===END ICANN DOMAINS===') || !text.includes('===END PRIVATE DOMAINS===')) throw new Error(t('listsInvalid', 'Public Suffix List'));
    return text;
  },
  tranco: async () => {
    // One line per site, "rank,domain", the most popular first.
    const lines = await fetchWithTimeout('https://tranco-list.eu/top-1m.csv.zip', (res) => firstLines(res.body!, POPULAR_SITES), TIMEOUT);
    const sites = lines.map((line) => line.split(',')[1]?.toLowerCase() ?? '').filter((site) => /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(site));
    if (sites.length < POPULAR_SITES * 0.9) throw new Error(t('listsInvalid', 'Tranco'));
    return sites.join('\n');
  },
};
type ListName = keyof typeof DOWNLOADS;

let psl: PslRules | null = null;
let allowlist: Set<string> | null = null;

async function stored(name: ListName): Promise<string | null> {
  const key = `list:${name}`;
  return ((await chrome.storage.local.get(key))[key] as string | undefined) ?? null;
}

async function getPsl(): Promise<PslRules> {
  if (!psl) psl = parsePsl((await stored('psl')) ?? bundledPsl);
  return psl;
}

export async function suffixInfo(hostname: string): Promise<SuffixResult> {
  return lookup(await getPsl(), hostname);
}

/** Before a host becomes official: "co.uk" or "pages.dev" would cover the sites of everybody there. */
export async function refuseSharedSuffix(host: string): Promise<void> {
  if (!(await suffixInfo(host)).registrableDomain) throw new Error(t('errSuffix', host));
}

export async function isAllowlisted(registrableDomain: string | null): Promise<boolean> {
  if (!registrableDomain) return false;
  if (!allowlist) {
    const text = await stored('tranco');
    allowlist = new Set(text ? text.split('\n').filter(Boolean) : BUILTIN_ALLOWLIST);
  }
  return allowlist.has(registrableDomain);
}

/**
 * Downloads the lists older than `maxAge` days and returns a status message. Never
 * less than one: the Public Suffix List asks not to be downloaded more often.
 */
export async function updateLists(maxAge: number): Promise<string> {
  const settings = await getSettings();
  if (settings.localOnly) return t('listsLocalOnly');
  if (settings.disableListUpdates) return t('listsDisabled');
  const times = ((await chrome.storage.local.get('listTimes')).listTimes ?? {}) as Partial<Record<ListName, number>>;
  const old = (Object.keys(DOWNLOADS) as ListName[]).filter((name) => !(Date.now() - (times[name] ?? 0) < maxAge * DAY));
  if (!old.length) return t('listsCurrent');

  const results = await Promise.allSettled(
    old.map(async (name) => {
      const text = await DOWNLOADS[name]();
      times[name] = Date.now();
      await chrome.storage.local.set({ [`list:${name}`]: text });
    }),
  );
  await chrome.storage.local.set({ listTimes: times });
  psl = allowlist = null; // reload lazily
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return t('listsUpdated');
}
