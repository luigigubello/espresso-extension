// Static lists published daily by .github/workflows/lists.yml on the `lists` branch:
// the Public Suffix List, a Tranco top list (allowlist) and a phishing feed.
// A PSL snapshot and a tiny allowlist ship with the extension as fallbacks.

import bundledPsl from '../../data/public_suffix_list.dat';
import { BUILTIN_ALLOWLIST } from '../shared/defaults.ts';
import { hostnameOf } from '../shared/hostname.ts';
import { lookup, parsePsl, type PslRules, type SuffixResult } from '../shared/psl.ts';
import { getSettings } from '../shared/storage.ts';
import { fetchJson, fetchText } from './net.ts';

type ListName = 'psl' | 'tranco' | 'feed';

interface RemoteManifest {
  generatedAt: string;
  files: Record<ListName, { path: string; sha256: string; entries: number }>;
}

let psl: PslRules | null = null;
let allowlist: Set<string> | null = null;
let feed: Set<string> | null = null;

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

export async function isAllowlisted(registrableDomain: string | null): Promise<boolean> {
  if (!registrableDomain) return false;
  if (!allowlist) {
    const text = await stored('tranco');
    allowlist = new Set(text ? text.split('\n').filter(Boolean) : BUILTIN_ALLOWLIST);
  }
  return allowlist.has(registrableDomain);
}

export async function isInPhishingFeed(hostname: string): Promise<boolean> {
  if (!feed) {
    const text = await stored('feed');
    feed = new Set(
      (text ?? '')
        .split('\n')
        .map((l) => hostnameOf(l.trim()) ?? l.trim().toLowerCase())
        .filter(Boolean),
    );
  }
  return feed.has(hostname);
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Downloads the lists if a newer version is published. Returns a status message. */
export async function updateLists(): Promise<string> {
  const settings = await getSettings();
  if (settings.localOnly) return 'Local only mode: lists are not downloaded.';
  if (settings.disableListUpdates) return 'List updates are disabled.';
  const base = settings.listsBaseUrl.endsWith('/') ? settings.listsBaseUrl : `${settings.listsBaseUrl}/`;
  const manifest = await fetchJson<RemoteManifest>(`${base}manifest.json`);
  const current = (await chrome.storage.local.get('listsGeneratedAt')).listsGeneratedAt as string | undefined;
  if (current === manifest.generatedAt) return `Lists already up to date (${current}).`;

  const updates: Record<string, string> = {};
  for (const name of ['psl', 'tranco', 'feed'] as const) {
    const file = manifest.files[name];
    if (!file) continue;
    const text = await fetchText(new URL(file.path, base).href, 30000, 20_000_000);
    if ((await sha256Hex(text)) !== file.sha256) throw new Error(`Checksum mismatch for ${name}`);
    updates[`list:${name}`] = text;
  }
  await chrome.storage.local.set({ ...updates, listsGeneratedAt: manifest.generatedAt });
  psl = allowlist = feed = null; // reload lazily
  return `Lists updated (${manifest.generatedAt}).`;
}
