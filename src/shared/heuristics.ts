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

/**
 * Kits look for robots and send them elsewhere, to hide from the scanners. The
 * check alone means nothing: 4 of 10 honest logins have it. Where the robot goes
 * is not considered, because the kit chooses it.
 */
const ROBOT_CHECK = /navigator\s*(?:\.\s*|\[\s*["'])webdriver|["']webdriver["']|_selenium|__(?:webdriver|driver)_evaluate|callPhantom|_phantom|phantomjs|HeadlessChrome|domAutomation/gi;
const LEAVES =
  /\blocation(?:["']\s*\])?(?:\s*\.\s*href|\s*\[\s*["']href["']\s*\])?\s*=(?!=)|\blocation(?:["']\s*\])?\s*(?:\.\s*|\[\s*["'])(?:replace|assign)(?:["']\s*\])?\s*\(|about:blank|window\s*\.\s*close\s*\(/;
/** How far after the check the page must be left, in characters. */
const LEAVES_WITHIN = 200;

function hidesFromScanners(code: string): boolean {
  for (const m of code.matchAll(ROBOT_CHECK)) {
    const end = m.index + m[0].length;
    if (LEAVES.test(code.slice(end, end + LEAVES_WITHIN))) return true;
  }
  return false;
}

const MAX_PAYLOADS = 20;
const MAX_PAYLOAD = 400_000;

/** The code with its escapes decoded (\x6c, \u006c, %6c), followed by the texts that it keeps in base64. */
function revealed(code: string): string {
  const plain = code.replace(/\\x([0-7][0-9a-f])|\\u00([0-7][0-9a-f])|%([2-7][0-9a-f])/gi, (_, x, u, p) => String.fromCharCode(parseInt(x ?? u ?? p, 16)));
  const payloads: string[] = [];
  for (const [, text] of code.matchAll(/["'`]([A-Za-z0-9+/]{80,}={0,2})["'`]/g)) {
    if (payloads.length === MAX_PAYLOADS) break;
    try {
      payloads.push(atob(text!.slice(0, MAX_PAYLOAD)));
    } catch {
      // not base64
    }
  }
  return [plain, ...payloads].join('\n');
}

/** Services that kits use to receive what the user types and to know where they are. */
const EXFIL_PATTERNS: Array<[string, RegExp]> = [
  // With the key of a bot, or completed by the code. Help texts show "bot<token>".
  ['telegram bot', /api\.telegram\.org\/bot(?:\d{6,}:|\$\{|["'`]\s*(?:\+|\.\s*concat\b))/i],
  ['ip geolocation', /ipapi\.co|ip-api\.com|ipinfo\.io|ipify\.org|geoplugin\.net|ipgeolocation\.io|ipwho\.is/i],
  ['form-to-email service', /formspree\.io|formsubmit\.co|getform\.io/i],
];

function count(re: RegExp, s: string): number {
  return s.match(re)?.length ?? 0;
}

/** Names given by javascript-obfuscator, the most common tool: _0x1a2b. */
const OBFUSCATED_NAME = /\b_0x[0-9a-f]{4,6}\b/gi;
const MIN_NAMES = 20;
/** Letters and digits written as \x61 or \u0061. Quotes and symbols are escaped on honest pages too. */
const ESCAPED_LETTER = /\\(?:x|u00)(?:3\d|[46][1-9a-f]|[57][0-9a])/gi;
const MIN_ESCAPED = 50;

const DECODE = String.raw`(?:window\s*\.\s*)?(?:atob|unescape|decodeURIComponent|String\s*\.\s*fromCharCode)\s*\(`;
/** Decodes a text and runs it: eval(atob("…")), or the same in two steps. */
const UNPACKS = [
  new RegExp(String.raw`\b(?:eval|Function|setTimeout)\s*\(\s*${DECODE}`),
  new RegExp(String.raw`\b([\w$]+)\s*=\s*${DECODE}[^;]*;[^{}]{0,300}\b(?:eval|Function)\s*\(\s*\1\s*\)`),
  // A whole page. Old analytics snippets write a short text this way.
  new RegExp(String.raw`\bdocument\s*\.\s*write(?:ln)?\s*\(\s*${DECODE}\s*["'\x60][^"'\x60]{500}`),
];

/**
 * `inline`: written in the page. Files are not checked for the style of their
 * code, because honest ones (captchas, tag managers) look obfuscated too.
 */
export function analyzeScript(code: string, inline = true): ScriptReport {
  const sample = code.length > 2_000_000 ? code.slice(0, 2_000_000) : code;
  const readable = revealed(sample);
  return {
    obfuscated:
      UNPACKS.some((re) => re.test(sample)) ||
      (inline && (count(OBFUSCATED_NAME, sample) >= MIN_NAMES || count(ESCAPED_LETTER, sample) >= MIN_ESCAPED)),
    cloaking: hidesFromScanners(readable),
    exfiltration: EXFIL_PATTERNS.filter(([, re]) => re.test(readable)).map(([n]) => n),
    antiDebug: count(/\bdebugger\b/g, sample),
  };
}

export function looksLikeTurnstile(scriptUrls: readonly string[], html: string): boolean {
  return (
    scriptUrls.some((u) => /challenges\.cloudflare\.com\/turnstile/.test(u)) ||
    /cf-turnstile|challenges\.cloudflare\.com\/turnstile/.test(html)
  );
}
