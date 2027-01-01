// On a page that is probably phishing, asks before the user types a password.
// The answer is valid until the page is left, and does not mark it as trusted.
//
// Runs in the page and in its frames. Only the page shows the question: a frame
// reports the attempt and waits.

import type { Verdict } from '../shared/types.ts';
import { button, element, leaveButton, mount, warningIcon } from './overlay.ts';

/** What to do when the user goes to a password field, or null if there is nothing to ask. */
let onAttempt: (() => void) | null = null;
let allowed = false;
let field: HTMLInputElement | null = null;
let stopping = false;

export function guardPasswords(ask: (() => void) | null): void {
  const wasOff = !onAttempt;
  onAttempt = allowed ? null : ask;
  if (!onAttempt || !wasOff) return;
  // The user may already be in the field when the verdict arrives.
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (isPassword(active)) stop(active);
}

export function passwordsAllowed(): boolean {
  return allowed;
}

export function allowPasswords(): void {
  allowed = true;
  onAttempt = null;
  field?.focus();
}

function isPassword(target: unknown): target is HTMLInputElement {
  return target instanceof HTMLInputElement && target.type === 'password';
}

function stop(target: HTMLInputElement): void {
  if (stopping) return; // the page gives the focus back while it is being taken away
  stopping = true;
  field = target;
  target.blur();
  onAttempt?.();
  question?.title.focus({ preventScroll: true });
  stopping = false;
}

function intercept(e: Event): void {
  if (!onAttempt || !e.isTrusted) return;
  const target = e.composedPath()[0];
  if (!isPassword(target)) return;
  // The page may give the focus back to the field: what is typed must not get there.
  if (e.type !== 'focusin') {
    if (e instanceof KeyboardEvent && e.key === 'Tab') return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  stop(target);
}

for (const type of ['focusin', 'keydown', 'beforeinput']) addEventListener(type, intercept, true);

// --- The question -------------------------------------------------------------

/** A double click on the field must not press a button that appears under the pointer. */
const BUTTON_DELAY = 1000;

const STYLE = `
.veil {
  position: fixed; inset: 0; z-index: 2147483647; width: auto; height: auto; max-width: none; max-height: none; margin: 0; padding: 16px; border: 0;
  overflow: auto; background: rgba(43,26,16,.6); --edge: #6d130e;
  font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff;
}
.veil:popover-open, .veil.plain { display: grid; place-items: center; }
.box { width: 100%; max-width: 440px; display: grid; gap: 14px; padding: 20px; background: #b3261e; border-radius: 8px; border-bottom: 6px solid var(--edge); box-shadow: 0 12px 40px rgba(43,26,16,.5); overflow-wrap: anywhere; }
.head { display: flex; gap: 14px; align-items: center; }
h1 { font-size: 20px; line-height: 1.25; font-weight: 800; outline: none; }
.address { padding: 8px 12px; border-radius: 6px; background: var(--edge); font-weight: 700; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
@media (max-width: 600px), (max-height: 480px) {
  .veil { font-size: 14px; }
  .box { max-width: 360px; gap: 12px; padding: 16px; border-bottom-width: 5px; }
  .head { gap: 10px; }
  h1 { font-size: 18px; }
  .icon { width: 32px; height: 32px; font-size: 19px; }
}
`;

let question: { title: HTMLElement; close: () => void } | null = null;

export function askBeforeTyping(verdict: Verdict, onAllow: () => void): void {
  if (question) return;
  const { texts } = verdict;
  const veil = element('div', 'veil');
  const box = element('div', 'box');
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-labelledby', 'title');
  box.setAttribute('aria-describedby', 'text');

  const title = element('h1', '', texts.questionTitle);
  title.id = 'title';
  title.tabIndex = -1;
  const head = element('div', 'head');
  head.append(warningIcon(), title);
  const text = element('p', '', texts.questionText);
  text.id = 'text';

  const anyway = button(texts.typeAnyway, 'quiet', () => {
    closeQuestion();
    onAllow();
  });
  anyway.disabled = true;
  setTimeout(() => (anyway.disabled = false), BUTTON_DELAY);
  const actions = element('div', 'actions');
  actions.append(leaveButton(texts.leavePage), anyway);
  box.append(head, text, element('p', 'address', verdict.hostname), actions);
  veil.append(box);

  // On the window, because a click on an empty spot takes the focus away from the question.
  const onKey = (e: KeyboardEvent) => {
    if (e.isTrusted && e.key === 'Escape') closeQuestion();
  };
  addEventListener('keydown', onKey, true);
  const unmount = mount('espresso-question', STYLE, veil, () => {
    // The top layer is above every element of the page, whatever its z-index.
    if (typeof veil.showPopover === 'function') {
      veil.popover = 'manual';
      if (!veil.matches(':popover-open')) veil.showPopover();
    } else veil.classList.add('plain');
  });
  question = {
    title,
    close: () => {
      removeEventListener('keydown', onKey, true);
      unmount();
    },
  };
  title.focus({ preventScroll: true });
}

export function closeQuestion(): void {
  question?.close();
  question = null;
}
