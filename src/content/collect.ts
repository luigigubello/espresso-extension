// Collects page signals from the DOM. Runs in the content script.

import { looksLikeTurnstile, normalizeText } from '../shared/heuristics.ts';
import type { FieldLocation } from '../shared/messages.ts';
import type { PageSignals } from '../shared/types.ts';

const MAX_TEXT = 20_000;
const MAX_INLINE_SCRIPT = 500_000;
const MAX_INLINE_TOTAL = 2_000_000;
const NON_JS_TYPES = /json|template|text\/(html|x-template)|importmap|speculationrules/i;

const LOGIN_BUTTON = /\b(sign in|log ?in|next|continue|accedi|avanti|continua|anmelden|connexion|iniciar sesi[oó]n)\b/i;
const IDENTIFIER_FIELD = /e-?mail|user(name)?|login|account|phone|utente/i;

function host(u: string): string | null {
  try {
    const url = new URL(u, location.href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
}

function visibleIdentifiers(root: ParentNode): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>('input')].filter(
    (i) =>
      isVisible(i) &&
      !['hidden', 'checkbox', 'radio', 'submit', 'button', 'search', 'password'].includes(i.type) &&
      (i.type === 'email' ||
        /username|email/.test(i.autocomplete) ||
        IDENTIFIER_FIELD.test(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute('aria-label') ?? ''}`)),
  );
}

/** Where the first field of the login form is now, or null if it is not on screen. */
export function locateLoginField(): FieldLocation | null {
  const password = [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')].find(isVisible);
  // Next to a password, the e-mail field of a newsletter form does not count.
  const field = visibleIdentifiers(password ? (password.form ?? document) : document)[0] ?? password;
  if (!field) return null;
  const r = field.getBoundingClientRect();
  // With pinch zoom, the screenshot shows only the visual viewport.
  const vv = window.visualViewport;
  const zoomed = !!vv && vv.scale > 1.01;
  const viewport = zoomed ? { width: vv.width, height: vv.height } : { width: innerWidth, height: innerHeight };
  const x = r.left - (zoomed ? vv.offsetLeft : 0);
  const y = r.top - (zoomed ? vv.offsetTop : 0);
  if (x < 0 || y < 0 || x >= viewport.width || y + r.height > viewport.height) return null;
  const front = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  // Labels and icons of the form itself are often drawn over the field.
  const form = field.form ?? field.parentElement?.parentElement ?? field;
  return { x, y, width: r.width, height: r.height, viewport, passwordStep: field === password, covered: !!front && !form.contains(front) };
}

export function detectLogin(): { hasPasswordField: boolean; hasLoginForm: boolean } {
  const passwords = [...document.querySelectorAll('input[type="password"]')];
  const hasPasswordField = passwords.some(isVisible);
  let hasLoginForm = hasPasswordField;
  if (!hasLoginForm) {
    // Two-step logins (Microsoft, Google...) ask for the e-mail first.
    const ids = visibleIdentifiers(document);
    const buttons = [...document.querySelectorAll('button, input[type="submit"], [role="button"]')];
    hasLoginForm =
      ids.length > 0 &&
      buttons.some((b) => LOGIN_BUTTON.test((b as HTMLInputElement).value || b.textContent || ''));
  }
  return { hasPasswordField, hasLoginForm };
}

const MAX_CACHED_SCRIPTS = 6;
const MAX_CACHED_TOTAL = 1_500_000;

/**
 * Reads same-origin scripts back from the HTTP cache. "only-if-cached" fails
 * instead of using the network, so this is allowed in local only mode too.
 * Scripts from other origins cannot be read this way.
 */
export async function readCachedScripts(urls: string[]): Promise<PageSignals['cachedScripts']> {
  const sameOrigin = urls.filter((u) => new URL(u).origin === location.origin).slice(0, MAX_CACHED_SCRIPTS);
  const out: PageSignals['cachedScripts'] = [];
  let total = 0;
  for (const url of sameOrigin) {
    try {
      const res = await fetch(url, { cache: 'only-if-cached', mode: 'same-origin' });
      if (!res.ok) continue;
      const code = await res.text();
      total += code.length;
      if (total > MAX_CACHED_TOTAL) break;
      out.push({ url, code });
    } catch {
      // not in the cache
    }
  }
  return out;
}

export async function collectSignals(includeScripts: boolean): Promise<PageSignals> {
  const { hasPasswordField, hasLoginForm } = detectLogin();

  const formActionHosts = [
    ...new Set(
      [...document.forms]
        .map((f) => f.getAttribute('action'))
        .filter((a): a is string => !!a && !a.startsWith('javascript:'))
        .map(host)
        .filter((h): h is string => !!h),
    ),
  ];

  const resourceUrls = [
    ...performance.getEntriesByType('resource').map((e) => e.name),
    ...[...document.querySelectorAll<HTMLImageElement>('img[src]')].map((i) => i.src),
    ...[...document.querySelectorAll<HTMLLinkElement>('link[href]')].map((l) => l.href),
  ];
  const resourceHosts = [...new Set(resourceUrls.map(host).filter((h): h is string => !!h))].slice(0, 300);

  const externalScriptUrls = [
    ...new Set(
      [...document.querySelectorAll<HTMLScriptElement>('script[src]')]
        .map((s) => s.src)
        .filter((u) => /^https?:/.test(u)),
    ),
  ];

  const inlineScripts: string[] = [];
  if (includeScripts) {
    let total = 0;
    for (const s of document.querySelectorAll<HTMLScriptElement>('script:not([src])')) {
      if (s.type && NON_JS_TYPES.test(s.type)) continue;
      const code = (s.textContent ?? '').slice(0, MAX_INLINE_SCRIPT);
      if (!code.trim()) continue;
      if (total + code.length > MAX_INLINE_TOTAL) break;
      total += code.length;
      inlineScripts.push(code);
    }
  }

  const iframeSrcs = [...document.querySelectorAll<HTMLIFrameElement>('iframe[src]')].map((f) => f.src);
  const hasTurnstile =
    !!document.querySelector('.cf-turnstile, [data-sitekey][class*="turnstile"]') ||
    looksLikeTurnstile([...externalScriptUrls, ...iframeSrcs], '');

  return {
    url: location.href,
    title: document.title.slice(0, 300),
    hasPasswordField,
    hasLoginForm,
    formActionHosts,
    resourceHosts,
    // innerText is the *rendered* text: it defeats keywords split across tags.
    text: normalizeText(document.body?.innerText ?? '').slice(0, MAX_TEXT),
    inlineScripts,
    externalScriptUrls: includeScripts ? externalScriptUrls : [],
    cachedScripts: includeScripts ? await readCachedScripts(externalScriptUrls) : [],
    hasTurnstile,
  };
}
