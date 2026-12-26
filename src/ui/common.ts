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

export function renderVerdict(container: HTMLElement, verdict: Verdict | null | undefined): void {
  container.replaceChildren();
  if (!verdict) {
    container.append(el('span', { className: 'muted', textContent: 'No analysis for this tab yet. Reload the page or press "Analyze again".' }));
    return;
  }
  container.append(
    el('div', {}, el('span', { className: `level ${verdict.level}`, textContent: LABELS[verdict.level] }), ` score ${verdict.score}`),
    el('div', { className: 'muted', textContent: verdict.hostname }),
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
