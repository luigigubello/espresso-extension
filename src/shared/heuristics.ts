// Pure heuristics on page text and JavaScript source. No DOM or browser API here,
// so everything can be unit tested with node:test.

import type { ScriptReport } from './types.ts';

const ZERO_WIDTH = /[\u200b-\u200f\u2060-\u2064\ufeff\u00ad]/g;

/** Normalises rendered text: lowercase, no zero-width chars, collapsed whitespace. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(ZERO_WIDTH, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function findPhrases(text: string, phrases: readonly string[]): string[] {
  const t = normalizeText(text);
  return phrases.filter((p) => t.includes(p));
}

export function findKeywords(text: string, keywords: readonly string[]): string[] {
  const t = normalizeText(text);
  return keywords.filter((k) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(k)}([^a-z0-9]|$)`).test(t));
}

/**
 * Keywords that a text uses outside its buttons: "Continue with Microsoft" is
 * on honest pages. Each button takes away one use of its own words, so a name
 * that is also in a heading is still found.
 */
export function findKeywordsOutside(text: string, buttons: readonly string[], keywords: readonly string[]): string[] {
  let t = normalizeText(text);
  for (const b of buttons) if (findKeywords(b, keywords).length) t = t.replace(b, () => ' | ');
  return findKeywords(t, keywords);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function shannonEntropy(s: string): number {
  if (!s.length) return 0;
  const freq = new Map<number, number>();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    freq.set(c, (freq.get(c) ?? 0) + 1);
  }
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function count(re: RegExp, s: string): number {
  return s.match(re)?.length ?? 0;
}

/** Strings typical of anti-bot / anti-sandbox checks (see espresso README). */
const ANTI_BOT_PATTERNS: Array<[string, RegExp]> = [
  ['navigator.webdriver', /navigator\s*\.\s*webdriver|["']webdriver["']/],
  ['selenium artifacts', /__selenium|_selenium|selenium-ide|__webdriver_evaluate|__driver_evaluate|cdc_[a-z0-9]{20,}/i],
  ['phantomjs', /callPhantom|_phantom|phantomjs/i],
  ['headless chrome', /HeadlessChrome/],
  ['plugins/mimeTypes check', /navigator\s*\.\s*(plugins|mimeTypes)\s*\.\s*length/],
  ['automation globals', /domAutomation|domAutomationController/],
];

/** Credential exfiltration endpoints and visitor geolocation services used by kits. */
const EXFIL_PATTERNS: Array<[string, RegExp]> = [
  ['telegram bot api', /api\.telegram\.org\/bot/i],
  ['discord webhook', /discord(app)?\.com\/api\/webhooks/i],
  ['ip geolocation', /ipapi\.co|ip-api\.com|ipinfo\.io|ipify\.org|geoplugin\.net|ipgeolocation\.io|ipwho\.is/i],
  ['form-to-email service', /formspree\.io|formsubmit\.co|getform\.io/i],
];

export function analyzeScript(code: string, source = 'inline'): ScriptReport {
  const sample = code.length > 2_000_000 ? code.slice(0, 2_000_000) : code;
  const lines = sample.split('\n');
  const longestLine = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const obfuscatorIdentifiers = count(/\b_0x[0-9a-f]{4,6}\b/gi, sample);
  const hexEscapes = count(/\\x[0-9a-f]{2}/gi, sample);
  const evalLike = count(/\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(\s*["'`]|setTimeout\s*\(\s*["'`]/g, sample);
  const decoders = count(/\batob\s*\(|String\.fromCharCode|\bunescape\s*\(|decodeURIComponent\s*\(\s*escape/g, sample);
  const base64Blobs = count(/["'`][A-Za-z0-9+/]{1000,}={0,2}["'`]/g, sample);
  const antiDebug = count(/\bdebugger\b/g, sample);
  const antiBot = ANTI_BOT_PATTERNS.filter(([, re]) => re.test(sample)).map(([n]) => n);
  const exfiltration = EXFIL_PATTERNS.filter(([, re]) => re.test(sample)).map(([n]) => n);
  const entropy = shannonEntropy(sample.slice(0, 200_000));

  // Weighted evidence of obfuscation, clamped to [0,1].
  let s = 0;
  if (obfuscatorIdentifiers >= 20) s += 0.45;
  else if (obfuscatorIdentifiers >= 5) s += 0.2;
  if (hexEscapes >= 50) s += 0.2;
  if (evalLike >= 1) s += 0.15;
  if (decoders >= 3) s += 0.1;
  if (base64Blobs >= 1) s += 0.15;
  if (antiDebug >= 3) s += 0.1;
  // Minified libraries have long lines too, so only count it with high entropy.
  if (longestLine > 5000 && entropy > 5.2) s += 0.1;

  return {
    source,
    length: code.length,
    entropy,
    obfuscatorIdentifiers,
    hexEscapes,
    evalLike,
    decoders,
    longestLine,
    base64Blobs,
    antiBot,
    exfiltration,
    antiDebug,
    obfuscationScore: Math.min(1, s),
  };
}

export function looksLikeTurnstile(scriptUrls: readonly string[], html: string): boolean {
  return (
    scriptUrls.some((u) => /challenges\.cloudflare\.com\/turnstile/.test(u)) ||
    /cf-turnstile|challenges\.cloudflare\.com\/turnstile/.test(html)
  );
}
