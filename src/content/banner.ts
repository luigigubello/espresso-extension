// Warning banner rendered in a closed shadow root, so page scripts and styles
// cannot read or restyle it. The page can still remove the host element: we
// put it back, and the toolbar badge stays as a signal the page cannot touch.

import type { Verdict } from '../shared/types.ts';

const STYLE = `
:host { all: initial; }
.bar {
  position: fixed; inset: 0 0 auto 0; z-index: 2147483647;
  font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: #fff; padding: 14px 18px; border-bottom: 5px solid var(--edge); box-shadow: 0 6px 18px rgba(43,26,16,.35);
  display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: center;
}
.dangerous { background: #b3261e; --edge: #6d130e; }
.suspicious { background: #b8500b; --edge: #6e2e04; }
.icon {
  flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%;
  background: #fff; color: var(--edge); font-size: 23px; font-weight: 800; line-height: 1;
}
.body { flex: 1 1 320px; min-width: 0; overflow-wrap: anywhere; }
h1 { font-size: 18px; line-height: 1.3; margin: 0; font-weight: 800; }
ul { margin: 4px 0 0; padding-left: 18px; }
li { margin: 2px 0; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; }
button {
  font: inherit; font-weight: 700; border-radius: 6px; padding: 7px 14px; margin: 0 0 3px; cursor: pointer;
  border: 1.5px solid #fff; background: transparent; color: #fff;
}
button.primary { background: #fffdf8; color: #2b1a10; border-color: #2b1a10; box-shadow: 0 3px 0 #2b1a10; }
button.primary:active { transform: translateY(3px); box-shadow: none; }
button:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
@media (max-width: 600px) {
  .bar { font-size: 14px; padding: 12px 14px; }
  .body { flex-basis: 200px; }
  h1 { font-size: 16px; }
  .icon { width: 32px; height: 32px; font-size: 19px; align-self: start; }
  .actions { flex-basis: 100%; }
}
`;

let host: HTMLElement | null = null;
let keeper: MutationObserver | null = null;
/** What the banner says now, to leave it alone when a new verdict says the same. */
let shown = '';
let dismissed: Verdict['level'] | null = null;

export interface BannerActions {
  onFalsePositive: () => void;
}

export function showBanner(verdict: Verdict, actions: BannerActions): void {
  // Whoever dismissed "suspicious" must still see "probably phishing".
  if (dismissed === verdict.level || dismissed === 'dangerous') return;
  const reasons = verdict.findings.filter((x) => x.weight >= 5).slice(0, 3).map((x) => x.plain);
  const content = JSON.stringify([verdict.level, reasons]);
  if (host && shown === content) return; // do not move buttons under the pointer
  hideBanner();
  shown = content;
  host = document.createElement('espresso-warning');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLE;

  const bar = document.createElement('div');
  bar.className = `bar ${verdict.level}`;
  bar.setAttribute('role', 'alert');

  const icon = document.createElement('div');
  icon.className = 'icon';
  icon.textContent = '!';
  icon.setAttribute('aria-hidden', 'true');

  const body = document.createElement('div');
  body.className = 'body';
  const h1 = document.createElement('h1');
  h1.textContent =
    verdict.level === 'dangerous'
      ? 'This page is probably phishing. Do not enter your password.'
      : 'This page looks suspicious. Be careful before you sign in.';
  const ul = document.createElement('ul');
  for (const reason of reasons) {
    const li = document.createElement('li');
    li.textContent = reason; // textContent only: never innerHTML with page data
    ul.append(li);
  }
  body.append(h1, ul);

  const btns = document.createElement('div');
  btns.className = 'actions';
  const leave = button('Leave this page', true, () => {
    if (history.length > 1) history.back();
    else location.replace('about:blank');
  });
  const dismiss = button('Dismiss', false, () => {
    dismissed = verdict.level;
    hideBanner();
  });
  const fp = button('Not phishing', false, actions.onFalsePositive);
  btns.append(leave, dismiss, fp);

  bar.append(icon, body, btns);
  root.append(style, bar);
  attach();
}

function button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (primary) b.className = 'primary';
  b.addEventListener('click', (e) => {
    if (!e.isTrusted) return; // ignore clicks synthesised by the page
    e.stopPropagation();
    onClick();
  });
  return b;
}

function attach(): void {
  if (!host) return;
  document.documentElement.append(host);
  keeper?.disconnect();
  keeper = new MutationObserver(() => {
    if (host && !host.isConnected) document.documentElement.append(host);
  });
  keeper.observe(document.documentElement, { childList: true });
}

/** Hides the banner while a screenshot is taken, without removing it. */
export function setBannerVisible(visible: boolean): void {
  host?.style.setProperty('visibility', visible ? 'visible' : 'hidden', 'important');
}

export function hasBanner(): boolean {
  return !!host;
}

export function hideBanner(): void {
  keeper?.disconnect();
  keeper = null;
  host?.remove();
  host = null;
}
