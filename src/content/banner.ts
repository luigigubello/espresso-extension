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
/* Phones, also on their side: the reasons use the whole width and the buttons fit in one line, to leave the page visible. */
@media (max-width: 600px), (max-height: 480px) {
  .bar { font-size: 13px; line-height: 1.35; padding: 10px 12px; gap: 6px 10px; border-bottom-width: 4px; }
  .body { display: contents; }
  h1 { flex: 1 1 0; min-width: 0; font-size: 15px; line-height: 1.25; }
  ul { flex-basis: 100%; margin: 0; }
  .icon { width: 28px; height: 28px; font-size: 17px; }
  .actions { flex-basis: 100%; gap: 6px; margin-top: 2px; }
  button { padding: 7px 9px; }
  button.quiet { font-size: 12px; padding: 7px 0; }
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
  const { texts } = verdict;
  const reasons = verdict.findings.filter((x) => x.weight >= 5).slice(0, 3).map((x) => x.plain);
  const content = JSON.stringify([verdict.level, reasons, texts.lang]);
  if (remove && shown === content) return; // do not move buttons under the pointer
  hideBanner();
  shown = content;

  const bar = element('div', `bar ${verdict.level}`);
  bar.setAttribute('role', 'alert');
  const body = element('div', 'body');
  const list = element('ul');
  list.append(...reasons.map((reason) => element('li', '', reason)));
  body.append(
    element('h1', '', verdict.level === 'dangerous' ? texts.bannerDangerous : texts.bannerSuspicious),
    list,
  );
  const actionsBox = element('div', 'actions');
  actionsBox.append(
    leaveButton(texts.leavePage),
    button(texts.dismiss, '', () => {
      dismissed = verdict.level;
      hideBanner();
    }),
    // Less visible than the others: phishing pages ask people to press it.
    button(texts.falseAlarm, 'quiet', actions.onFalseAlarm),
  );
  bar.append(warningIcon(), body, actionsBox);
  remove = mount('espresso-warning', STYLE, bar);
}

export function hideBanner(): void {
  remove?.();
  remove = null;
}
