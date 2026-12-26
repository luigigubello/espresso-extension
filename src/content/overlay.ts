// What the banner and the password question have in common: a closed shadow
// root, so page scripts and styles cannot read or restyle it. The page can
// still remove the host element: it is put back.

import { t } from '../shared/i18n.ts';

/** "!important" inside a shadow root wins over the style sheets and the style attribute of the page. */
const BASE_STYLE = `
:host { all: initial !important; display: block !important; }
* { box-sizing: border-box; }
h1, p, ul { margin: 0; }
button {
  font: inherit; font-weight: 700; border-radius: 6px; padding: 7px 14px; margin: 0 0 3px; cursor: pointer;
  border: 1.5px solid currentColor; background: transparent; color: inherit;
}
button.primary { background: #fffdf8; color: #2b1a10; border-color: #2b1a10; box-shadow: 0 3px 0 #2b1a10; }
button.primary:active { transform: translateY(3px); box-shadow: none; }
button.quiet { font-size: 13px; font-weight: 600; padding: 7px 6px; border-color: transparent; text-decoration: underline; text-underline-offset: 3px; }
button:focus-visible { outline: 3px solid currentColor; outline-offset: 2px; }
button:disabled { opacity: .5; cursor: default; }
.icon {
  flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%;
  background: #fff; color: var(--edge); font-size: 23px; font-weight: 800; line-height: 1;
}
`;

const shown = new Set<HTMLElement>();

/** Adds `content` to the page and keeps it there until the returned function is called. */
export function mount(tag: string, style: string, content: HTMLElement, onAttach = () => {}): () => void {
  const host = document.createElement(tag);
  const sheet = document.createElement('style');
  sheet.textContent = BASE_STYLE + style;
  host.attachShadow({ mode: 'closed' }).append(sheet, content);
  const attach = () => {
    document.documentElement.append(host);
    onAttach();
  };
  // Also when the page moves it, for example into a hidden element.
  const keeper = new MutationObserver(() => {
    if (host.parentNode !== document.documentElement) attach();
  });
  shown.add(content);
  attach();
  keeper.observe(document.documentElement, { childList: true });
  return () => {
    keeper.disconnect();
    shown.delete(content);
    host.remove();
  };
}

export function hasOverlay(): boolean {
  return shown.size > 0;
}

/** Hides everything while a screenshot is taken, without removing it. */
export function setOverlaysVisible(visible: boolean): void {
  for (const content of shown) content.style.visibility = visible ? '' : 'hidden';
}

/** Page data only as text: never innerHTML. */
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

export function warningIcon(): HTMLElement {
  const icon = element('div', 'icon', '!');
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = element('button', className, label);
  b.type = 'button';
  b.addEventListener('click', (e) => {
    if (!e.isTrusted) return; // ignore clicks synthesised by the page
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function leaveButton(): HTMLButtonElement {
  return button(t('leavePage'), 'primary', () => {
    if (history.length > 1) history.back();
    else location.replace('about:blank');
  });
}
