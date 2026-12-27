// Content script, injected at document_idle in the page and in its frames.
// The page sends its signals and shows the banner. A frame only reports that it
// has a login, then answers the questions of the background.

import { send, type FieldLocation, type FrameField, type FrameReport, type TabMessage } from '../shared/messages.ts';
import type { Verdict } from '../shared/types.ts';
import { askForLogin } from './approve.ts';
import { hideBanner, showBanner } from './banner.ts';
import { collectSignals, detectLogin, locateInFrame, locateLoginFields, visibleFrames } from './collect.ts';
import { allowPasswords, askBeforeTyping, closeQuestion, guardPasswords, passwordsAllowed } from './guard.ts';
import { hasOverlay, setOverlaysVisible } from './overlay.ts';

const isPage = window.top === window;

/** After this many analyses the next ones are spaced out, never stopped: the page could use them up on purpose. */
const FAST_RUNS = 6;
const SLOW_DELAY = 15_000;
let runs = 0;
let lastStep = 'none';
let timer: ReturnType<typeof setTimeout> | undefined;

/** Changes when a login form appears and when it goes from the e-mail to the password. */
function loginStep(login = detectLogin()): string {
  return login.hasPasswordField ? 'password' : login.hasLoginForm ? 'identifier' : 'none';
}

let current: Verdict | null | undefined;

/** The user went to a password field, in the page or in one of its frames. */
function passwordAttempt(): void {
  const allow = () => {
    allowPasswords();
    send({ type: 'allow-password' }).catch(() => {});
  };
  if (passwordsAllowed()) allow(); // a frame that was loaded after the answer
  else if (current?.level === 'dangerous') askBeforeTyping(current, allow);
}

function render(verdict: Verdict | null | undefined): void {
  current = verdict;
  guardPasswords(verdict?.level === 'dangerous' ? passwordAttempt : null);
  if (verdict?.level !== 'dangerous') closeQuestion();
  if (!verdict || verdict.falsePositive || (verdict.level !== 'dangerous' && verdict.level !== 'suspicious')) {
    hideBanner();
    return;
  }
  showBanner(verdict, {
    onFalseAlarm: () => {
      send({ type: 'open-false-positive', hostname: location.hostname, trusted: true }).catch(() => {});
    },
  });
}

async function run(): Promise<void> {
  timer = undefined;
  const step = loginStep();
  if (!isPage) {
    // Most frames never have a login, and stay silent.
    if (step === lastStep) return;
    lastStep = step;
    runs++;
    send({ type: 'frame-login' }).catch(() => {});
    return;
  }
  runs++;
  lastStep = step;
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

/** Hides the warnings, waits for the page to be painted without it, then locates the fields. */
async function locate(frames: FrameField[]): Promise<FieldLocation[]> {
  if (hasOverlay()) {
    setOverlaysVisible(false);
    clearTimeout(showAgain);
    showAgain = setTimeout(() => setOverlaysVisible(true), 1500); // if 'located' never arrives
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      setTimeout(resolve, 300);
    });
  }
  return locateLoginFields(frames);
}

async function frameReport(): Promise<FrameReport | null> {
  if (loginStep() === 'none') return null;
  return { signals: await collectSignals(true), origin: self.origin, field: locateInFrame() };
}

chrome.runtime.onMessage.addListener((msg: TabMessage, _sender, sendResponse) => {
  if (!isPage) {
    if (msg.type === 'locate-in-frame') sendResponse(locateInFrame());
    if (msg.type === 'guard-passwords') guardPasswords(msg.on ? () => void send({ type: 'password-attempt' }).catch(() => {}) : null);
    if (msg.type === 'password-allowed') allowPasswords();
    if (msg.type !== 'frame-signals') return undefined;
    frameReport().then(sendResponse, () => sendResponse(null));
    return true; // answered asynchronously
  }
  if (msg.type === 'locate') {
    locate(msg.frames).then(sendResponse, () => sendResponse([]));
    return true;
  }
  if (msg.type === 'visible-frames') sendResponse(visibleFrames(msg.frames));
  if (msg.type === 'located') {
    clearTimeout(showAgain);
    setOverlaysVisible(true);
  }
  if (msg.type === 'verdict') render(msg.verdict);
  if (msg.type === 'password-attempt') passwordAttempt();
  if (msg.type === 'ask-login') {
    askForLogin(msg, {
      onApprove: () => void send({ type: 'login-approved' }).catch(() => {}),
      onReopen: () => void send({ type: 'login-reopen' }).catch(() => {}),
    });
  }
  if (msg.type === 'collect') schedule(0);
  return undefined;
});

schedule(300);
// Phishing kits often show the form only after a captcha or a delay, or
// switch from the e-mail step to the password step without reloading.
// detectLogin() reads layout, so check at most a couple of times per second.
let pendingCheck = false;
function check(): void {
  if (pendingCheck) return;
  pendingCheck = true;
  setTimeout(() => {
    pendingCheck = false;
    // An analysis already on its way is not postponed, or a page that never
    // stops changing (an animation is enough) would never be analysed.
    if (timer === undefined && loginStep() !== lastStep) schedule(runs < FAST_RUNS ? 1200 : SLOW_DELAY);
  }, 600);
}
const observer = new MutationObserver(check);
observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] });
// A hidden frame gets a size when the page shows it, without changing inside.
if (!isPage) addEventListener('resize', check);
// Stop observing after a while to save battery on mobile.
setTimeout(() => observer.disconnect(), 5 * 60 * 1000);
