// Typed wrappers around chrome.storage. Works in Chrome and Firefox (MV3),
// both of which expose the promise based `chrome.*` namespace.

import { decode } from './fingerprint.ts';
import { SERVICES } from './builtin-services.ts';
import { DEFAULT_SETTINGS } from './defaults.ts';
import { readTrustedSites } from './trust.ts';
import { DEFAULT_SERVICES, withBuiltins } from './services.ts';
import type { DomainInfo, NavigationInfo, ProtectedService, Settings, TrustedSite, Verdict } from './types.ts';

const local = () => chrome.storage.local;
// storage.session lives in memory and survives service worker restarts.
const session = () => chrome.storage.session ?? chrome.storage.local;

async function getLocal<T>(key: string, fallback: T): Promise<T> {
  const r = await local().get(key);
  return (r[key] as T | undefined) ?? fallback;
}

export async function getSettings(): Promise<Settings> {
  const stored = await getLocal<Partial<Settings>>('settings', {});
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(s: Partial<Settings>): Promise<void> {
  // Store only what was changed, so that new defaults reach existing users.
  await local().set({ settings: { ...(await getLocal<Partial<Settings>>('settings', {})), ...s } });
}

export async function getServices(): Promise<ProtectedService[]> {
  const [stored, choice] = await Promise.all([getLocal<ProtectedService[]>('services', []), getSettings()]);
  // Drop references saved in a format that this version cannot compare.
  return withBuiltins(stored, choice).map((s) => ({ ...s, references: s.references.filter((r) => decode(r.print)) }));
}

export async function saveServices(services: ProtectedService[]): Promise<void> {
  await local().set({ services });
}

/**
 * Reads, changes and saves the services under a lock shared by the background
 * and the extension pages: a page being learned and an open settings tab must
 * not overwrite each other. Nothing is saved if `change` throws.
 */
export function editServices<T>(change: (services: ProtectedService[]) => T): Promise<T> {
  return navigator.locks.request('services', async () => {
    const services = await getServices();
    const result = change(services);
    await saveServices(services);
    return result;
  }) as Promise<T>;
}

/** Protects a service that ships with the extension, as it is at the start, or stops doing it. */
export async function protectBuiltin(id: string, on: boolean): Promise<void> {
  const community = !!SERVICES[id]?.community;
  const key = community ? 'communityServices' : 'removedServices';
  await navigator.locks.request('choice', async () => {
    const others = (await getSettings())[key].filter((s) => s !== id);
    await saveSettings({ [key]: on === community ? [...others, id] : others });
  });
  await editServices(() => {}); // saves the new list, which open pages are waiting for
}

/** Sites are trusted per full hostname, never per registrable domain (see trustKey()). */
export async function getTrustedSites(): Promise<TrustedSite[]> {
  return readTrustedSites(await getLocal<unknown>('falsePositives', []));
}

export async function editTrustedSites(change: (sites: TrustedSite[]) => TrustedSite[]): Promise<void> {
  await navigator.locks.request('trusted', async () => {
    await local().set({ falsePositives: readTrustedSites(change(await getTrustedSites())) });
  });
}

/** Replaces the entry of the same site, if any. */
export function trust(site: TrustedSite): Promise<void> {
  return editTrustedSites((all) => [...all.filter((s) => s.key !== site.key), site]);
}

export function stopTrusting(key: string): Promise<void> {
  return editTrustedSites((all) => all.filter((s) => s.key !== key));
}

// --- Domain cache -----------------------------------------------------------

const DOMAIN_TTL = 7 * 24 * 60 * 60 * 1000;

export async function getCachedDomain(domain: string, now = Date.now()): Promise<DomainInfo | null> {
  const cache = await getLocal<Record<string, DomainInfo>>('domainCache', {});
  const hit = cache[domain];
  return hit && now - hit.fetchedAt < DOMAIN_TTL ? hit : null;
}

export async function setCachedDomain(info: DomainInfo): Promise<void> {
  const cache = await getLocal<Record<string, DomainInfo>>('domainCache', {});
  cache[info.registrableDomain] = info;
  // Keep the cache bounded.
  const entries = Object.entries(cache).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt).slice(0, 2000);
  await local().set({ domainCache: Object.fromEntries(entries) });
}

// --- Per-tab state (session storage) -----------------------------------------

export async function getNavigation(tabId: number): Promise<NavigationInfo | null> {
  const key = `nav:${tabId}`;
  const r = await session().get(key);
  return (r[key] as NavigationInfo | undefined) ?? null;
}

export async function setNavigation(tabId: number, nav: NavigationInfo): Promise<void> {
  await session().set({ [`nav:${tabId}`]: nav });
}

/** Frames that reported a login. Some may be gone: whoever uses them has to ask. */
export async function getLoginFrameIds(tabId: number): Promise<number[]> {
  const key = `frames:${tabId}`;
  return ((await session().get(key))[key] as number[] | undefined) ?? [];
}

export async function addLoginFrame(tabId: number, frameId: number): Promise<void> {
  await navigator.locks.request('frames', async () => {
    const ids = (await getLoginFrameIds(tabId)).filter((id) => id !== frameId);
    await session().set({ [`frames:${tabId}`]: [...ids, frameId].slice(-50) });
  });
}

export async function getVerdict(tabId: number): Promise<Verdict | null> {
  const key = `verdict:${tabId}`;
  const r = await session().get(key);
  return (r[key] as Verdict | undefined) ?? null;
}

export async function setVerdict(tabId: number, verdict: Verdict): Promise<void> {
  await session().set({ [`verdict:${tabId}`]: verdict });
}

export async function clearVerdict(tabId: number): Promise<void> {
  await session().remove(`verdict:${tabId}`);
}

export async function clearTab(tabId: number): Promise<void> {
  await session().remove([`nav:${tabId}`, `verdict:${tabId}`, `frames:${tabId}`]);
}
