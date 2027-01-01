// The box in the window that the extension opens to learn a login. The user may
// be signed in there, and only the user can say when the login page is on screen.

import type { TabMessage } from '../shared/messages.ts';
import { isDark } from '../shared/theme.ts';
import { button, element, mount } from './overlay.ts';

// In a corner: account menus are at the top, cookie notices mostly at the bottom.
const STYLE = `
.box {
  position: fixed; left: 16px; bottom: 16px; width: 340px; max-width: calc(100vw - 32px);
  font: 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere;
  --fg: #2b1a10; --line: #2b1a10; --problem: #b3261e; --ring: #8a5215;
  color: var(--fg); background: #fffdf8; border: 2px solid var(--line); border-radius: 8px; box-shadow: 0 5px 0 rgba(43,26,16,.3);
  padding: 14px 16px; display: grid; gap: 10px;
}
h1 { font-size: 17px; line-height: 1.3; font-weight: 800; }
.box.dark { --fg: #f5ecdc; --line: #8a6b4f; --problem: #ff9488; --side: #8a6b4f; --ring: #f5bd6e; background: #231912; }
.problem { font-weight: 700; color: var(--problem); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
button.primary { background: #e09a45; }
`;

type Ask = Extract<TabMessage, { type: 'ask-login' }>;

let remove: (() => void) | null = null;
let shown = 0;

/** The background repeats the question, because the user may go to another page. */
export function askForLogin({ round, theme, texts }: Ask, actions: { onApprove: () => void; onReopen: () => void }): void {
  if (round === shown) return;
  shown = round; // also after the answer, for a repetition that was already on its way
  remove?.();
  const box = element('div', isDark(theme) ? 'box dark' : 'box');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', texts.title);
  const row = element('div', 'actions');
  row.append(
    button(texts.approve, 'primary', () => {
      remove?.();
      remove = null;
      actions.onApprove();
    }),
    button(texts.reopen, 'quiet', actions.onReopen),
  );
  box.append(element('h1', '', texts.title));
  if (texts.problem) box.append(element('p', 'problem', texts.problem));
  box.append(element('p', '', texts.text), row);
  remove = mount('espresso-approve', STYLE, box);
}
