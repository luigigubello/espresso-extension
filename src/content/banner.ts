// Warning banner at the top of the page. The toolbar badge stays as a signal
// that the page cannot touch.

import type { Verdict } from '../shared/types.ts';
import { button, element, leaveButton, mount, warningIcon } from './overlay.ts';

const STYLE = `
.bar {
  position: fixed; inset: 0 0 auto 0; z-index: 2147483647;
  font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: #fff; padding: 14px 18px; border-bottom: 5px solid var(--edge); box-shadow: 0 6px 18px rgba(43,26,16,.35);
  display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: center;
}
.dangerous { background: #b3261e; --edge: #6d130e; }
.suspicious { background: #b8500b; --edge: #6e2e04; }
.body { flex: 1 1 320px; min-width: 0; overflow-wrap: anywhere; }
h1 { font-size: 18px; line-height: 1.3; font-weight: 800; }
ul { margin-top: 4px; padding-left: 18px; }
li { margin: 2px 0; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
@media (max-width: 600px) {
  .bar { font-size: 14px; padding: 12px 14px; }
  .body { flex-basis: 200px; }
  h1 { font-size: 16px; }
  .icon { width: 32px; height: 32px; font-size: 19px; align-self: start; }
  .actions { flex-basis: 100%; }
}
`;

let remove: (() => void) | null = null;
/** What the banner says now, to leave it alone when a new verdict says the same. */
let shown = '';
let dismissed: Verdict['level'] | null = null;

export interface BannerActions {
  onFalseAlarm: () => void;
}

export function showBanner(verdict: Verdict, actions: BannerActions): void {
  // Whoever dismissed "suspicious" must still see "probably phishing".
  if (dismissed === verdict.level || dismissed === 'dangerous') return;
  const reasons = verdict.findings.filter((x) => x.weight >= 5).slice(0, 3).map((x) => x.plain);
  const content = JSON.stringify([verdict.level, reasons]);
  if (remove && shown === content) return; // do not move buttons under the pointer
  hideBanner();
  shown = content;

  const bar = element('div', `bar ${verdict.level}`);
  bar.setAttribute('role', 'alert');
  const body = element('div', 'body');
  const list = element('ul');
  list.append(...reasons.map((reason) => element('li', '', reason)));
  body.append(
    element(
      'h1',
      '',
      verdict.level === 'dangerous'
        ? 'This page is probably phishing. Do not enter your password.'
        : 'This page looks suspicious. Be careful before you sign in.',
    ),
    list,
  );
  const actionsBox = element('div', 'actions');
  actionsBox.append(
    leaveButton(),
    button('Dismiss', '', () => {
      dismissed = verdict.level;
      hideBanner();
    }),
    // Less visible than the others: phishing pages ask people to press it.
    button('False alarm?', 'quiet', actions.onFalseAlarm),
  );
  bar.append(warningIcon(), body, actionsBox);
  remove = mount('espresso-warning', STYLE, bar);
}

export function hideBanner(): void {
  remove?.();
  remove = null;
}
