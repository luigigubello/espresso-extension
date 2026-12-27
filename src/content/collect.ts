// Collects page signals from the DOM. Runs in the content script.

import { looksLikeTurnstile, normalizeText } from '../shared/heuristics.ts';
import type { FieldLocation, FrameField } from '../shared/messages.ts';
import type { PageSignals } from '../shared/types.ts';

const MAX_TEXT = 20_000;
const MAX_INLINE_SCRIPT = 500_000;
const MAX_INLINE_TOTAL = 2_000_000;
const NON_JS_TYPES = /json|template|text\/(html|x-template)|importmap|speculationrules/i;

const LOGIN_BUTTON = /\b(sign in|log ?in|next|continue|accedi|avanti|continua|anmelden|connexion|iniciar sesi[oó]n)\b/i;
/** A longer text is not a button, whatever the page calls it. */
const MAX_BUTTON = 60;
const MAX_BUTTONS = 200;
const IDENTIFIER_FIELD = /e-?mail|user(name)?|login|account|phone|utente/i;

function host(u: string): string | null {
  try {
    const url = new URL(u, document.baseURI);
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

function findLoginField(): { field: HTMLInputElement; passwordStep: boolean } | null {
  const password = [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')].find(isVisible);
  // Next to a password, the e-mail field of a newsletter form does not count.
  const field = visibleIdentifiers(password ? (password.form ?? document) : document)[0] ?? password;
  return field ? { field, passwordStep: field === password } : null;
}

/** Something else, such as a cookie notice, is in front of the field. */
function isCovered(field: HTMLInputElement, r: DOMRect): boolean {
  const front = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  // Labels and icons of the form itself are often drawn over the field.
  const form = field.form ?? field.parentElement?.parentElement ?? field;
  return !!front && !form.contains(front);
}

/** In a frame: where the first field of the login form is, or null if it is not on screen. */
export function locateInFrame(): FrameField | null {
  const login = findLoginField();
  if (!login) return null;
  const r = login.field.getBoundingClientRect();
  if (r.left < 0 || r.top < 0 || r.left >= innerWidth || r.bottom > innerHeight) return null;
  let at = { x: r.left, y: r.top };
  // Climb as far as the browser allows, that is through frames of the same origin.
  let win: Window = window;
  while (win.parent !== win) {
    const frame = frameElementOf(win);
    if (!frame) break;
    at = toOuter(frame, at);
    win = win.parent;
  }
  return {
    ...at,
    width: r.width,
    height: r.height,
    passwordStep: login.passwordStep,
    covered: isCovered(login.field, r),
    frame: win.parent === win ? null : { width: win.innerWidth, height: win.innerHeight, url: win.location.href },
  };
}

function frameElementOf(win: Window): HTMLElement | null {
  try {
    return win.frameElement as HTMLElement | null;
  } catch {
    return null; // the parent is of another origin
  }
}

/** From a position inside a frame to the same position in the document that contains it. */
function toOuter(frame: HTMLElement, at: { x: number; y: number }): { x: number; y: number } {
  const r = frame.getBoundingClientRect();
  const st = getComputedStyle(frame);
  const scale = frame.offsetWidth ? r.width / frame.offsetWidth : 1;
  return {
    x: r.left + (frame.clientLeft + parseFloat(st.paddingLeft) + at.x) * scale,
    y: r.top + (frame.clientTop + parseFloat(st.paddingTop) + at.y) * scale,
  };
}

/**
 * The element of a frame that described itself. The browser does not say which
 * one it is, but the size of the frame does. Null if it is not certain, for
 * example for a frame inside a frame of another site.
 */
function findFrameElement(frame: { width: number; height: number; url: string }): HTMLIFrameElement | null {
  const sameSize = [...document.querySelectorAll<HTMLIFrameElement>('iframe, frame')].filter((f) => {
    const st = getComputedStyle(f);
    const width = f.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    const height = f.clientHeight - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom);
    return Math.abs(width - frame.width) <= 1 && Math.abs(height - frame.height) <= 1;
  });
  const sameUrl = sameSize.filter((f) => f.src === frame.url);
  if (sameUrl.length === 1) return sameUrl[0]!;
  return sameSize.length === 1 ? sameSize[0]! : null;
}

/** In the page: false only for the frames that are surely hidden. */
export function visibleFrames(frames: Array<FrameField | null>): boolean[] {
  return frames.map((f) => {
    const element = f?.frame && findFrameElement(f.frame);
    return !element || isVisible(element);
  });
}

/** Words of a hostname that say nothing about whose it is. */
const COMMON_LABEL = /^(www|login|account|accounts|auth|secure|signin|mobile)$/;

/**
 * What the page calls its logo. The page decides, so this is only used to learn
 * a genuine login: the marks of an unknown page are all compared.
 */
function findLogo(): DOMRect | null {
  const names = location.hostname.split('.').filter((l) => l.length >= 4 && !COMMON_LABEL.test(l));
  const named = (text: string) => names.some((n) => text.includes(n));
  // An image with only a class like "icon-github" may be any icon of the site: the last choice.
  let icon: Element | null = null;
  for (const el of document.querySelectorAll('img, svg, [class*="logo" i], [id*="logo" i]')) {
    // In a button it may be the logo of somebody else.
    if (el.closest('button, [role="button"], input') || !isVisible(el)) continue;
    const near = [el, el.parentElement, el.closest('a')].filter((e) => !!e);
    const read = (from: Element[], attributes: string[]) =>
      from.flatMap((e) => attributes.map((a) => e.getAttribute(a) ?? '')).join(' ').toLowerCase();
    const title = read(near, ['alt', 'title', 'aria-label']);
    if (/logo|wordmark/.test(read(near, ['id', 'class', 'data-testid']) + title) || named(title)) return el.getBoundingClientRect();
    if (!icon && el.matches('img, svg') && named(read([el], ['id', 'class', 'data-testid']))) icon = el;
  }
  return icon?.getBoundingClientRect() ?? null;
}

/** In the page: the login fields that are on screen now, first its own and then those of its frames. */
export function locateLoginFields(frames: FrameField[]): FieldLocation[] {
  // With pinch zoom, the screenshot shows only the visual viewport.
  const vv = window.visualViewport;
  const zoomed = !!vv && vv.scale > 1.01;
  const viewport = zoomed ? { width: vv.width, height: vv.height } : { width: innerWidth, height: innerHeight };
  const found: FieldLocation[] = [];
  const [dx, dy] = zoomed ? [vv.offsetLeft, vv.offsetTop] : [0, 0];
  const mark = findLogo();
  const logo = mark && { x: mark.x - dx, y: mark.y - dy, width: mark.width, height: mark.height };
  const add = (r: Omit<FieldLocation, 'viewport' | 'logo'>) => {
    const x = r.x - dx;
    const y = r.y - dy;
    if (x >= 0 && y >= 0 && x < viewport.width && y + r.height <= viewport.height) found.push({ ...r, x, y, viewport, logo });
  };

  const own = findLoginField();
  if (own) {
    const r = own.field.getBoundingClientRect();
    add({ x: r.left, y: r.top, width: r.width, height: r.height, passwordStep: own.passwordStep, covered: isCovered(own.field, r), frame: null });
  }
  for (const [i, f] of frames.entries()) {
    const { width, height, passwordStep } = f;
    if (!f.frame) {
      add({ x: f.x, y: f.y, width, height, passwordStep, covered: f.covered, frame: i });
      continue;
    }
    const element = findFrameElement(f.frame);
    if (!element || !isVisible(element)) continue;
    const at = toOuter(element, f);
    const front = document.elementFromPoint(at.x + width / 2, at.y + height / 2);
    add({ ...at, width, height, passwordStep, covered: f.covered || (!!front && front !== element), frame: i });
  }
  return found;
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

/** What the buttons say, and the links that look like one ("Log in with Microsoft"). */
function buttonTexts(): string[] {
  const clickable = 'button, [role="button"], a';
  return [...document.querySelectorAll<HTMLElement>(clickable)]
    // A hidden one is not in the text of the page.
    .filter((b) => !b.parentElement?.closest(clickable) && isVisible(b))
    .slice(0, MAX_BUTTONS)
    .map((b) => ({ text: normalizeText(b.innerText ?? ''), link: b.matches('a:not([role="button"])') }))
    .filter(({ text, link }) => text && text.length <= MAX_BUTTON && (!link || LOGIN_BUTTON.test(text)))
    .map(({ text }) => text);
}

const MAX_CACHED_SCRIPTS = 6;
const MAX_CACHED_TOTAL = 1_500_000;

/**
 * Reads same-origin scripts back from the HTTP cache. "only-if-cached" fails
 * instead of using the network, so this is allowed in local only mode too.
 * Scripts from other origins cannot be read this way.
 */
export async function readCachedScripts(urls: string[]): Promise<PageSignals['cachedScripts']> {
  const sameOrigin = urls.filter((u) => new URL(u).origin === self.origin).slice(0, MAX_CACHED_SCRIPTS);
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
        .filter((a): a is string => !!a)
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

  // innerText is the *rendered* text: it defeats keywords split across tags.
  const text = normalizeText(document.body?.innerText ?? '');

  return {
    url: location.href,
    title: document.title.slice(0, 300),
    hasPasswordField,
    hasLoginForm,
    formActionHosts,
    resourceHosts,
    text: text.slice(0, MAX_TEXT),
    // In a text that is cut, a button may be missing.
    buttons: text.length > MAX_TEXT ? [] : buttonTexts(),
    inlineScripts,
    externalScriptUrls: includeScripts ? externalScriptUrls : [],
    cachedScripts: includeScripts ? await readCachedScripts(externalScriptUrls) : [],
    hasTurnstile,
  };
}
