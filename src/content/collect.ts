// Collects page signals from the DOM. Runs in the content script.

import { looksLikeTurnstile, normalizeText } from '../shared/heuristics.ts';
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

export function detectLogin(): { hasPasswordField: boolean; hasLoginForm: boolean } {
  const passwords = [...document.querySelectorAll('input[type="password"]')];
  const hasPasswordField = passwords.some(isVisible);
  let hasLoginForm = hasPasswordField;
  if (!hasLoginForm) {
    // Two-step logins (Microsoft, Google...) ask for the e-mail first.
    const ids = [...document.querySelectorAll<HTMLInputElement>('input')].filter(
      (i) =>
        isVisible(i) &&
        (i.type === 'email' ||
          /username|email/.test(i.autocomplete) ||
          IDENTIFIER_FIELD.test(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute('aria-label') ?? ''}`)),
    );
    const buttons = [...document.querySelectorAll('button, input[type="submit"], [role="button"]')];
    hasLoginForm =
      ids.length > 0 &&
      buttons.some((b) => LOGIN_BUTTON.test((b as HTMLInputElement).value || b.textContent || ''));
  }
  return { hasPasswordField, hasLoginForm };
}

export function collectSignals(includeScripts: boolean): PageSignals {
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
    hasTurnstile,
  };
}
