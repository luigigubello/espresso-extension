// Content script, injected in top frames at document_idle.

import { send, type FieldLocation, type TabMessage } from '../shared/messages.ts';
import type { Verdict } from '../shared/types.ts';
import { hasBanner, hideBanner, setBannerVisible, showBanner } from './banner.ts';
import { collectSignals, detectLogin, locateLoginField } from './collect.ts';

const MAX_RUNS = 6;
let runs = 0;
let lastLoginState = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function render(verdict: Verdict | null | undefined): void {
  if (!verdict || verdict.falsePositive || (verdict.level !== 'dangerous' && verdict.level !== 'suspicious')) {
    hideBanner();
    return;
  }
  showBanner(verdict, {
    onFalsePositive: () => {
      send({ type: 'open-false-positive', hostname: location.hostname, trusted: true }).catch(() => {});
    },
  });
}

async function run(): Promise<void> {
  if (runs >= MAX_RUNS) return;
  runs++;
  const login = detectLogin();
  lastLoginState = login.hasPasswordField || login.hasLoginForm;
  try {
    const res = await send({ type: 'page-signals', signals: await collectSignals(lastLoginState) });
    if (res.ok) render(res.verdict);
  } catch {
    // extension reloaded or background unavailable
  }
}

function schedule(delay: number): void {
  clearTimeout(timer);
  timer = setTimeout(run, delay);
}

let showAgain: ReturnType<typeof setTimeout> | undefined;

/** Hides the banner, waits for the page to be painted without it, then locates the field. */
async function locate(): Promise<FieldLocation | null> {
  if (hasBanner()) {
    setBannerVisible(false);
    clearTimeout(showAgain);
    showAgain = setTimeout(() => setBannerVisible(true), 1500); // if 'located' never arrives
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      setTimeout(resolve, 300);
    });
  }
  return locateLoginField();
}

chrome.runtime.onMessage.addListener((msg: TabMessage, _sender, sendResponse) => {
  if (msg.type === 'locate') {
    locate().then(sendResponse, () => sendResponse(null));
    return true; // answered asynchronously
  }
  if (msg.type === 'located') {
    clearTimeout(showAgain);
    setBannerVisible(true);
  }
  if (msg.type === 'verdict') render(msg.verdict);
  if (msg.type === 'collect') {
    runs = Math.min(runs, MAX_RUNS - 1);
    schedule(0);
  }
  return undefined;
});

if (window.top === window) {
  schedule(300);
  // Phishing kits often show the form only after a captcha or a delay, or
  // switch from the e-mail step to the password step without reloading.
  // detectLogin() reads layout, so check at most a couple of times per second.
  let pendingCheck = false;
  const observer = new MutationObserver(() => {
    if (pendingCheck) return;
    pendingCheck = true;
    setTimeout(() => {
      pendingCheck = false;
      const l = detectLogin();
      if ((l.hasPasswordField || l.hasLoginForm) !== lastLoginState) schedule(1200);
    }, 600);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] });
  // Stop observing after a while to save battery on mobile.
  setTimeout(() => observer.disconnect(), 5 * 60 * 1000);
}
