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

const LABELS: Record<Verdict['level'], string> = {
  dangerous: 'Probably phishing',
  suspicious: 'Suspicious',
  unknown: 'No strong signals',
  safe: 'Nothing suspicious',
};

const ADVICE: Record<Verdict['level'], { title: string; text: string }> = {
  dangerous: { title: 'This is probably a scam', text: 'Do not type your password. Close this page.' },
  suspicious: { title: 'Be careful here', text: 'Something does not add up. Do not sign in unless you typed the address yourself.' },
  unknown: { title: 'No alarm on this page', text: 'Espresso does not know this login. Before you sign in, check that the address is the one you expect.' },
  safe: { title: 'Nothing suspicious', text: 'Espresso found no reason to worry on this page.' },
};

const NOT_ANALYSED = 'This page has not been checked yet. Reload it, or press "Analyze again".';

/** For everybody: what to do and why, without scores. */
export function renderAdvice(container: HTMLElement, verdict: Verdict | null | undefined): void {
  if (!verdict) {
    container.replaceChildren(el('span', { className: 'muted', textContent: NOT_ANALYSED }));
    return;
  }
  let { title, text } = ADVICE[verdict.level];
  const official = verdict.findings.find((f) => f.id === 'service.legit');
  if (verdict.falsePositive) {
    title = 'You trust this site';
    text = 'Espresso shows no warnings here, because you asked it not to.';
  } else if (official && verdict.level === 'safe') {
    title = 'Official login';
    text = official.plain;
  }
  container.replaceChildren(
    el('div', { className: `advice ${verdict.level}` }, el('strong', { textContent: title }), el('span', { textContent: text })),
    el('p', {}, 'Address: ', el('strong', { className: 'host', textContent: verdict.hostname })),
  );
  if (verdict.frameHost) container.append(el('p', {}, 'The login form comes from: ', el('strong', { className: 'host', textContent: verdict.frameHost })));
  const reasons = verdict.findings.filter((f) => f.weight >= 5).slice(0, 4);
  if (!verdict.falsePositive && (verdict.level === 'dangerous' || verdict.level === 'suspicious')) {
    container.append(el('ul', { className: 'findings' }, ...reasons.map((f) => el('li', { textContent: f.plain }))));
  }
  if (verdict.pending) container.append(el('p', { className: 'muted', textContent: 'Still checking…' }));
}

/** For the advanced view: score and every finding with its weight. */
export function renderVerdict(container: HTMLElement, verdict: Verdict | null | undefined): void {
  container.replaceChildren();
  if (!verdict) {
    container.append(el('span', { className: 'muted', textContent: NOT_ANALYSED }));
    return;
  }
  container.append(
    el('div', {}, el('span', { className: `level ${verdict.level}`, textContent: LABELS[verdict.level] }), ` score ${verdict.score}`),
    el('div', { className: 'muted', textContent: verdict.hostname + (verdict.frameHost ? ` (login frame: ${verdict.frameHost})` : '') }),
  );
  if (verdict.pending) {
    container.append(el('p', { className: 'muted', textContent: 'Still checking the age of the domain and the scripts…' }));
  }
  if (verdict.falsePositive) {
    container.append(el('p', { className: 'muted', textContent: 'You marked this site as a false positive.' }));
  }
  const ul = el('ul', { className: 'findings' });
  for (const f of verdict.findings) {
    ul.append(el('li', { className: f.weight < 0 ? 'neg' : '', textContent: `${f.message} (${f.weight > 0 ? '+' : ''}${f.weight})` }));
  }
  if (verdict.findings.length) container.append(ul);
}
