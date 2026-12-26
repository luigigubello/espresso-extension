// Content script, injected in top frames at document_idle.

import { send, type FieldLocation, type TabMessage } from '../shared/messages.ts';
import type { Verdict } from '../shared/types.ts';
import { hasBanner, hideBanner, setBannerVisible, showBanner } from './banner.ts';
import { collectSignals, detectLogin, locateLoginField } from './collect.ts';

/** After this many analyses the next ones are spaced out, never stopped: the page could use them up on purpose. */
const FAST_RUNS = 6;
const SLOW_DELAY = 15_000;
let runs = 0;
let lastStep = '';
let timer: ReturnType<typeof setTimeout> | undefined;

/** Changes when a login form appears and when it goes from the e-mail to the password. */
function loginStep(login = detectLogin()): string {
  return login.hasPasswordField ? 'password' : login.hasLoginForm ? 'identifier' : 'none';
}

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
  timer = undefined;
  runs++;
  lastStep = loginStep();
  try {
    // The background also sends each verdict as a message, the early one included.
    const res = await send({ type: 'page-signals', signals: await collectSignals(lastStep !== 'none') });
    if (res.ok && res.verdict) render(res.verdict);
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
  if (msg.type === 'collect') schedule(0);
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
      // An analysis already on its way is not postponed, or a page that never
      // stops changing (an animation is enough) would never be analysed.
      if (timer === undefined && loginStep() !== lastStep) schedule(runs < FAST_RUNS ? 1200 : SLOW_DELAY);
    }, 600);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] });
  // Stop observing after a while to save battery on mobile.
  setTimeout(() => observer.disconnect(), 5 * 60 * 1000);
}
