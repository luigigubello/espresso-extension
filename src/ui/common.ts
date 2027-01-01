import { loadLanguage, t, type MessageKey } from '../shared/i18n.ts';
import type { Settings, Verdict } from '../shared/types.ts';
import { followTheme } from './theme.ts';

export function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} not found`);
  return el;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<'className' | 'textContent' | 'title', string>> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
}

/** Drawn with lines, on a grid of 16×16. */
export function icon(d: string): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

/** A red bin. `label` says what it removes, for screen readers and on hover. */
export function binButton(label: string): HTMLButtonElement {
  const button = el('button', { className: 'bin', title: label }, icon('M2.5 4h11M6 4V2.5h4V4M4 4l.6 9.5h6.8L12 4M6.7 6.7v4.2M9.3 6.7v4.2'));
  button.setAttribute('aria-label', label);
  return button;
}

/** The pages have no text of their own: every page calls this before anything else. */
export async function initPage(): Promise<void> {
  await Promise.all([loadLanguage(), followTheme()]);
  document.documentElement.lang = t('lang');
  for (const e of document.querySelectorAll<HTMLElement>('[data-i18n]')) e.textContent = t(e.dataset.i18n as MessageKey);
  for (const e of document.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]')) e.placeholder = t(e.dataset.i18nPlaceholder as MessageKey);
  chrome.storage.onChanged.addListener(({ settings }) => {
    const language = (s: unknown) => (s as Partial<Settings> | undefined)?.language ?? '';
    if (settings && language(settings.oldValue) !== language(settings.newValue)) location.reload();
  });
}

const LABELS = {
  dangerous: 'levelDangerous',
  suspicious: 'levelSuspicious',
  unknown: 'levelUnknown',
  safe: 'levelSafe',
} as const satisfies Record<Verdict['level'], MessageKey>;

const ADVICE = {
  dangerous: ['adviceDangerousTitle', 'adviceDangerousText'],
  suspicious: ['adviceSuspiciousTitle', 'adviceSuspiciousText'],
  unknown: ['adviceUnknownTitle', 'adviceUnknownText'],
  safe: ['adviceSafeTitle', 'adviceSafeText'],
} as const satisfies Record<Verdict['level'], [MessageKey, MessageKey]>;

/** For everybody: what to do and why, without scores. */
export function renderAdvice(container: HTMLElement, verdict: Verdict | null | undefined): void {
  if (!verdict) {
    container.replaceChildren(el('span', { className: 'muted', textContent: t('notAnalysed') }));
    return;
  }
  let [title, text] = ADVICE[verdict.level].map((key) => t(key)) as [string, string];
  const official = verdict.findings.find((f) => f.id === 'service.legit');
  if (verdict.falsePositive) {
    title = t('adviceTrustedTitle');
    text = t('adviceTrustedText');
  } else if (official && verdict.level === 'safe') {
    title = t('adviceOfficialTitle');
    text = official.plain;
  }
  container.replaceChildren(
    el('div', { className: `advice ${verdict.level}` }, el('strong', { textContent: title }), el('span', { textContent: text })),
    el('p', {}, `${t('address')} `, el('strong', { className: 'host', textContent: verdict.hostname })),
  );
  if (verdict.frameHost) container.append(el('p', {}, `${t('loginComesFrom')} `, el('strong', { className: 'host', textContent: verdict.frameHost })));
  const reasons = verdict.findings.filter((f) => f.weight >= 5).slice(0, 4);
  if (!verdict.falsePositive && (verdict.level === 'dangerous' || verdict.level === 'suspicious')) {
    container.append(el('ul', { className: 'findings' }, ...reasons.map((f) => el('li', { textContent: f.plain }))));
  }
  if (verdict.pending) container.append(el('p', { className: 'muted', textContent: t('stillChecking') }));
}

/** For the advanced view: score and every finding with its weight. */
export function renderVerdict(container: HTMLElement, verdict: Verdict | null | undefined): void {
  container.replaceChildren();
  if (!verdict) {
    container.append(el('span', { className: 'muted', textContent: t('notAnalysed') }));
    return;
  }
  container.append(
    el('div', {}, el('span', { className: `level ${verdict.level}`, textContent: t(LABELS[verdict.level]) }), ` ${t('score', verdict.score)}`),
    el('div', { className: 'muted', textContent: verdict.hostname + (verdict.frameHost ? ` (${t('loginFrame', verdict.frameHost)})` : '') }),
  );
  if (verdict.pending) {
    container.append(el('p', { className: 'muted', textContent: t('stillCheckingDetails') }));
  }
  if (verdict.falsePositive) {
    container.append(el('p', { className: 'muted', textContent: t('markedFalseAlarm') }));
  }
  const ul = el('ul', { className: 'findings' });
  for (const f of verdict.findings) {
    ul.append(el('li', { className: f.weight < 0 ? 'neg' : '', textContent: `${f.message} (${f.weight > 0 ? '+' : ''}${f.weight})` }));
  }
  if (verdict.findings.length) container.append(ul);
}
