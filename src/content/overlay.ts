// What the banner and the password question have in common: a closed shadow
// root, so page scripts and styles cannot read or restyle it. The page can
// still remove the host element: it is put back.
//
// The content is a popover, which the browser draws in the top layer: above
// every element of the page, and out of reach of what the page does to the
// elements around it. A filter on <html> would make a red banner green, and a
// transform would move it out of the screen.

/** "!important" inside a shadow root wins over the style sheets and the style attribute of the page. */
const BASE_STYLE = `
:host { all: initial !important; display: block !important; }
* { box-sizing: border-box; }
[popover] { inset: auto; width: auto; height: auto; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; overflow: visible; }
h1, p, ul { margin: 0; }
button {
  font: inherit; font-weight: 700; border-radius: 6px; padding: 7px 14px; margin: 0 0 3px; cursor: pointer;
  border: 1.5px solid currentColor; background: transparent; color: inherit;
}
/* The edge below is inside the box, so that the focus ring goes around it (as in static/ui/ui.css). */
button.primary { background: #fffdf8; color: #2b1a10; border-color: var(--side, #2b1a10); box-shadow: inset 0 -3px 0 var(--side, #2b1a10); margin: 0; padding-bottom: 10px; }
button.primary:active { margin-top: 3px; padding-bottom: 7px; box-shadow: none; }
button.quiet { font-size: 13px; font-weight: 600; padding: 7px 6px; border-color: transparent; text-decoration: underline; text-underline-offset: 3px; }
button:focus-visible { outline: 2px solid var(--ring, #fff); outline-offset: 2px; } /* the warnings are red or orange */
button:disabled { opacity: .5; cursor: default; }
.icon {
  flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%;
  background: #fff; color: var(--edge); font-size: 23px; font-weight: 800; line-height: 1;
}
`;

const shown = new Set<HTMLElement>();
/** What has to stay above the other boxes. */
let first: HTMLElement | null = null;

/** The last popover that opens is above the others. */
function raise(content: HTMLElement): void {
  if (!content.isConnected) return; // it opens again when it is put back
  const focused = (content.getRootNode() as ShadowRoot).activeElement;
  content.hidePopover();
  content.showPopover();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
}

/** The top layer does not stop the zoom of <html>, which could make the content too small to read. */
function undoZoom(content: HTMLElement): void {
  const zoom = String(1 / (Number(getComputedStyle(document.documentElement).zoom) || 1));
  if (content.style.zoom !== zoom) content.style.zoom = zoom;
}

/** Adds `content` to the page and keeps it there, above the other boxes if asked, until the returned function is called. */
export function mount(tag: string, style: string, content: HTMLElement, above = false): () => void {
  const host = document.createElement(tag);
  const sheet = document.createElement('style');
  sheet.textContent = BASE_STYLE + style;
  host.attachShadow({ mode: 'closed' }).append(sheet, content);
  content.popover = 'manual'; // nothing else closes it
  const attach = () => {
    document.documentElement.append(host);
    if (!content.matches(':popover-open')) content.showPopover();
    undoZoom(content);
    if (first && first !== content) raise(first);
  };
  // Also when the page moves it, for example into a hidden element.
  const keeper = new MutationObserver(() => {
    if (host.parentNode !== document.documentElement) attach();
  });
  const sizes = new ResizeObserver(() => undoZoom(content));
  shown.add(content);
  if (above) first = content;
  attach();
  sizes.observe(content);
  keeper.observe(document.documentElement, { childList: true });
  return () => {
    keeper.disconnect();
    sizes.disconnect();
    if (first === content) first = null;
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

export function leaveButton(label: string): HTMLButtonElement {
  return button(label, 'primary', () => {
    if (history.length > 1) history.back();
    else location.replace('about:blank');
  });
}
