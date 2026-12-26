import { t, type MessageKey } from '../shared/i18n.ts';
import type { Verdict } from '../shared/types.ts';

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

// The pages have no text of their own. This runs before the script of the page.
document.documentElement.lang = t('lang');
for (const e of document.querySelectorAll<HTMLElement>('[data-i18n]')) e.textContent = t(e.dataset.i18n as MessageKey);
for (const e of document.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]')) e.placeholder = t(e.dataset.i18nPlaceholder as MessageKey);

const LABELS: Record<Verdict['level'], string> = {
  dangerous: t('levelDangerous'),
  suspicious: t('levelSuspicious'),
  unknown: t('levelUnknown'),
  safe: t('levelSafe'),
};

const ADVICE: Record<Verdict['level'], { title: string; text: string }> = {
  dangerous: { title: t('adviceDangerousTitle'), text: t('adviceDangerousText') },
  suspicious: { title: t('adviceSuspiciousTitle'), text: t('adviceSuspiciousText') },
  unknown: { title: t('adviceUnknownTitle'), text: t('adviceUnknownText') },
  safe: { title: t('adviceSafeTitle'), text: t('adviceSafeText') },
};

const NOT_ANALYSED = t('notAnalysed');

/** For everybody: what to do and why, without scores. */
export function renderAdvice(container: HTMLElement, verdict: Verdict | null | undefined): void {
  if (!verdict) {
    container.replaceChildren(el('span', { className: 'muted', textContent: NOT_ANALYSED }));
    return;
  }
  let { title, text } = ADVICE[verdict.level];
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
    container.append(el('span', { className: 'muted', textContent: NOT_ANALYSED }));
    return;
  }
  container.append(
    el('div', {}, el('span', { className: `level ${verdict.level}`, textContent: LABELS[verdict.level] }), ` ${t('score', verdict.score)}`),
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
