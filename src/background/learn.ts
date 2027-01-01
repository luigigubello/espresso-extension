// Learns how the real login pages look: by opening them on request, when the
// user saves the current page, and by itself when the user signs in as usual.

import { hostnameOf, isIpAddress, matchesAny } from '../shared/hostname.ts';
import { errorText, t } from '../shared/i18n.ts';
import type { Layout, LayoutResult, TabMessage } from '../shared/messages.ts';
import { addHosts, addService, refuseTakenName, serviceToLearn } from '../shared/services.ts';
import { clearTab, editServices, getLoginFrameIds, getServices, getSettings, getVerdict } from '../shared/storage.ts';
import { encode } from '../shared/fingerprint.ts';
import type { ProtectedService, Sample, Verdict } from '../shared/types.ts';
import { closestService, logoSimilarityOf, serviceSimilarity } from '../shared/visual.ts';
import { refuseSharedSuffix, suffixInfo } from './lists.ts';
import { loginFrames } from './frames.ts';
import { captureLogins, locateLogins, newReference, type CaptureResult } from './screenshot.ts';

/** Room for both layouts of both steps, in a few versions (language, theme). */
const MAX_REFERENCES_PER_SERVICE = 12;
/** A new screenshot this close to an existing reference adds nothing. */
const ALREADY_KNOWN = 0.97;

const SIZES: Record<Layout, { width: number; height: number }> = {
  computer: { width: 1280, height: 900 },
  phone: { width: 390, height: 844 },
};
/** For a form that should be there already. Then the user is asked. */
const FORM_TIMEOUT = 8000;
const LOAD_TIMEOUT = 20_000;
const VERDICT_TIMEOUT = 8000;
/** Longer: a measure is only useful with the slow lookups included. */
const MEASURE_TIMEOUT = 45_000;

/** Tabs opened by the calibration, where even official logins are analysed as unknown. */
export const asUnknown = new Set<number>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isKnown({ print, logo }: CaptureResult, service: ProtectedService): boolean {
  return serviceSimilarity(print, service) >= ALREADY_KNOWN && (!logo || logoSimilarityOf([logo], service) >= ALREADY_KNOWN);
}

function addCapture(service: ProtectedService, capture: CaptureResult, url: string): void {
  if (isKnown(capture, service)) return;
  service.references = [...service.references, newReference(capture, url)].slice(-MAX_REFERENCES_PER_SERVICE);
}

/** Called on every visit to an official login page, so it also learns the password step. */
export async function enroll(capture: CaptureResult, url: string, legit: readonly ProtectedService[]): Promise<void> {
  if (legit.every((s) => isKnown(capture, s))) return;
  const ids = new Set(legit.map((s) => s.id));
  await editServices((services) => {
    for (const s of services) if (ids.has(s.id)) addCapture(s, capture, url);
  });
}

/** Opens a login page, saves how it looks in each layout and closes it. */
export function learnLogin(address: string, serviceName: string, layouts: readonly Layout[]): Promise<LayoutResult[]> {
  return visit(address, layouts, async (page, layout) => {
    const { tabId } = page;
    const capture = await findLogin(page, true); // it becomes official, so the user confirms it
    if (layout === 'phone' && capture.viewport.width >= 600) throw new Error(t('errNarrow'));
    const url = (await chrome.tabs.get(tabId)).url ?? address;
    const host = hostnameOf(url);
    if (!host) throw new Error(t('errNotAPage'));
    await refuseSuspicious(tabId, host);
    const { registrableDomain } = await suffixInfo(host);
    const hosts = await loginHosts(tabId, host, capture);
    const name = await editServices((services) => {
      const service = serviceToLearn(services, serviceName, host, registrableDomain);
      addHosts(service, hosts);
      addCapture(service, capture, url);
      return service.name;
    });
    return { name: `${name} (${host})` };
  });
}

/**
 * The user says that it has the same login. It is not opened to check it: it would
 * look like a copy of the service, because it is one.
 */
export async function addLoginHost(serviceId: string, host: string): Promise<void> {
  if (!isIpAddress(host)) await refuseSharedSuffix(host);
  await editServices((services) => {
    const service = services.find((s) => s.id === serviceId);
    if (service) addHosts(service, [host]);
  });
}

/**
 * The page, and the frame with the login if it belongs to the same site (as for
 * Apple). Not a frame of another site: anyone may be able to publish forms there.
 */
async function loginHosts(tabId: number, host: string, capture: CaptureResult): Promise<string[]> {
  if (capture.frameId === null) return [host];
  const frame = (await loginFrames(tabId, host)).find((f) => f.frameId === capture.frameId);
  return frame && !frame.foreign ? [host, frame.host] : [host];
}

interface OpenedPage {
  tabId: number;
  /** undefined on Android, which has no windows. */
  windowId: number | undefined;
  /** Given by the user. */
  address: string;
  /** The page with the login that they approved, for the next layout. */
  approved?: string;
}

/** One window for the page, resized for each layout. It stops at the first error. */
async function visit(
  address: string,
  layouts: readonly Layout[],
  look: (page: OpenedPage, layout: Layout) => Promise<{ name?: string; sample?: Sample }>,
  prepare: (tabId: number) => void = () => {},
): Promise<LayoutResult[]> {
  const page = await openWindow(address, SIZES[layouts[0] ?? 'computer']);
  const { tabId } = page;
  prepare(tabId);
  const results: LayoutResult[] = [];
  try {
    for (const layout of layouts) {
      try {
        await load(page, SIZES[layout]);
        results.push({ layout, ok: true, ...(await look(page, layout)) });
      } catch (e) {
        const closed = !(await chrome.tabs.get(tabId).catch(() => null));
        results.push({ layout, ok: false, error: closed ? t('errClosed') : errorText(e) });
        break;
      }
    }
  } finally {
    await chrome.tabs.remove(tabId).catch(() => {});
  }
  return results;
}

/** An empty window. It comes to the front only when it needs the user, see askForLogin(). */
async function openWindow(address: string, size: { width: number; height: number }): Promise<OpenedPage> {
  const window = await chrome.windows?.create({ url: 'about:blank', type: 'popup', focused: false, ...size }).catch(() => undefined);
  // On Android the page opens in a tab, with the phone layout.
  const tabId = window?.tabs?.[0]?.id ?? (await chrome.tabs.create({ url: 'about:blank' })).id;
  if (tabId === undefined) throw new Error(t('errNotOpened'));
  return { tabId, windowId: window?.id, address };
}

async function load({ tabId, windowId, address, approved }: OpenedPage, size: { width: number; height: number }): Promise<void> {
  // Leave the previous layout first: its verdict must not be taken for the new one.
  await chrome.tabs.update(tabId, { url: 'about:blank' });
  for (let i = 0; i < 50; i++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete' && !hostnameOf(tab.url ?? '')) break;
    await sleep(100);
  }
  await clearTab(tabId);
  if (windowId !== undefined) {
    // Refused if too much of the window would be off a small screen: then try from its corner.
    await chrome.windows.update(windowId, size).catch(() => chrome.windows.update(windowId, { ...size, left: 0, top: 0 }).catch(() => {}));
  }
  await chrome.tabs.update(tabId, { url: approved ?? address });
}

/**
 * The user may be signed in, or on another page: then only they can bring the
 * login on screen. They are asked once: the next layout is the same address.
 */
async function findLogin(page: OpenedPage, confirm: boolean): Promise<CaptureResult> {
  if (confirm && !page.approved) await askForLogin(page, '');
  for (;;) {
    const found = await waitForLogin(page);
    if (typeof found === 'object') {
      page.approved ??= (await chrome.tabs.get(page.tabId)).url;
      return found;
    }
    const problem = t(found === 'covered' ? 'askCovered' : 'askMissing');
    if (page.approved) throw new Error(problem);
    await askForLogin(page, problem);
  }
}

const tasks = new Map<string, Promise<LayoutResult[]>>();

/**
 * The user has all the time they need, but the browser stops a background that
 * takes minutes to answer a message. So the settings page keeps asking.
 */
export function startTask(task: Promise<LayoutResult[]>): string {
  const id = crypto.randomUUID();
  tasks.set(id, task);
  task.catch(() => {}); // reported by resultOf()
  return id;
}

export async function resultOf(id: string): Promise<LayoutResult[] | undefined> {
  const task = tasks.get(id);
  if (!task) throw new Error(t('errInterrupted'));
  const results = await Promise.race([task, sleep(20_000).then(() => undefined)]);
  if (results) tasks.delete(id);
  return results;
}

const questions = new Map<number, (answer: 'login-approved' | 'login-reopen') => void>();
let round = Date.now(); // not to repeat a number if the background restarts

export function answerLogin(tabId: number, answer: 'login-approved' | 'login-reopen'): void {
  questions.get(tabId)?.(answer);
}

/** Shows a box in the page until the user approves, and again on every page they go to. */
async function askForLogin({ tabId, windowId, address }: OpenedPage, problem: string): Promise<void> {
  let approved = false;
  questions.set(tabId, (answer) => {
    if (answer === 'login-approved') approved = true;
    else chrome.tabs.update(tabId, { url: address }).catch(() => {});
  });
  const message: TabMessage = {
    type: 'ask-login',
    round: ++round,
    theme: (await getSettings()).theme,
    texts: { title: t('askTitle'), text: t('askText'), problem, approve: t('approve'), reopen: t('reopen') },
  };
  try {
    if (windowId !== undefined) await chrome.windows.update(windowId, { focused: true }).catch(() => {});
    while (!approved) {
      if (!(await chrome.tabs.get(tabId).catch(() => null))) throw new Error(t('errClosed'));
      await chrome.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => {}); // the page is loading
      await sleep(400);
    }
  } finally {
    questions.delete(tabId);
  }
}

/** Waits until the login form is there, uncovered and no longer moving. Otherwise says why not. */
async function waitForLogin({ tabId, windowId }: OpenedPage): Promise<CaptureResult | 'covered' | 'missing'> {
  const start = Date.now();
  let until = start + FORM_TIMEOUT;
  let before = '';
  let covered = false;
  let missed = 0;
  while (Date.now() < until) {
    await sleep(700);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error(t('errClosed'));
    // A slow site is not a missing form.
    if (tab.status !== 'complete' && Date.now() < start + LOAD_TIMEOUT) until = Date.now() + FORM_TIMEOUT;
    const frameIds = await getLoginFrameIds(tabId);
    const field = tab.status === 'complete' ? (await locateLogins(tabId, frameIds))[0] : null;
    covered = !!field?.covered;
    const now = field && !covered ? JSON.stringify(field) : '';
    if (now && now === before) {
      const [capture] = await captureLogins(tabId, frameIds);
      if (capture) return capture;
      // The system may not draw a window hidden by others. Then it has to come to the front.
      if (++missed === 2 && windowId !== undefined) await chrome.windows.update(windowId, { focused: true }).catch(() => {});
    }
    before = now;
  }
  return covered ? 'covered' : 'missing';
}

/** The final verdict, or the early one if the lookups take longer than `timeout`. */
async function waitForVerdict(tabId: number, timeout: number): Promise<Verdict> {
  const deadline = Date.now() + timeout;
  let verdict = await getVerdict(tabId);
  while ((!verdict || verdict.pending) && Date.now() < deadline) {
    await sleep(300);
    verdict = await getVerdict(tabId);
  }
  if (!verdict) throw new Error(t('errNotChecked'));
  return verdict;
}

/** Opens a genuine login page and measures it as if it were unknown. Saves nothing. */
export async function measureLogin(address: string, layouts: readonly Layout[]): Promise<LayoutResult[]> {
  let opened: number | undefined;
  try {
    return await visit(address, layouts, measure, (tabId) => asUnknown.add((opened = tabId)));
  } finally {
    if (opened !== undefined) asUnknown.delete(opened);
  }
}

async function measure(page: OpenedPage): Promise<{ sample: Sample }> {
  // Nothing is saved, so the user is asked only if the login does not appear by itself.
  const capture = await findLogin(page, false);
  const verdict = await waitForVerdict(page.tabId, MEASURE_TIMEOUT);
  if (verdict.pending) throw new Error(t('errLookups'));
  const others = (await getServices()).filter((s) => !matchesAny(verdict.hostname, s.legitDomains));
  const { origin, pathname } = new URL(verdict.url);
  return {
    sample: {
      page: origin + pathname,
      host: verdict.hostname,
      viewport: capture.viewport,
      score: verdict.score,
      level: verdict.level,
      findings: verdict.findings.map(({ id, weight }) => ({ id, weight })),
      closest: closestService(capture.print, others),
      print: encode(capture.print),
    },
  };
}

/** The address may come from a phishing message: what looks bad must not become official in one click. */
async function refuseSuspicious(tabId: number, host: string): Promise<void> {
  const verdict = await waitForVerdict(tabId, VERDICT_TIMEOUT);
  if (verdict.level === 'suspicious' || verdict.level === 'dangerous') {
    throw new Error(t('errSuspicious', host));
  }
}

/** Saves the page that the user is looking at. */
export async function saveReferenceFromTab(
  tabId: number,
  serviceId: string | null,
  serviceName: string,
  legitDomains: string[],
): Promise<string> {
  const url = (await chrome.tabs.get(tabId)).url ?? '';
  const host = hostnameOf(url);
  if (!host) throw new Error(t('errCannotSave'));
  const [capture] = await captureLogins(tabId, await getLoginFrameIds(tabId));
  if (!capture) throw new Error(t('errNoField'));

  const hosts = await loginHosts(tabId, host, capture);
  const { registrableDomain } = await suffixInfo(host);
  const typed = legitDomains.map((d) => d.trim().toLowerCase().replace(/^\*\./, '')).filter(Boolean);
  for (const d of typed) if (!isIpAddress(d)) await refuseSharedSuffix(d);
  return editServices((services) => {
    const existing = serviceId ? services.find((s) => s.id === serviceId) : undefined;
    if (!existing) refuseTakenName(services, serviceName, host, registrableDomain);
    const service = existing ?? addService(services, serviceName, []);
    addHosts(service, typed);
    if (!service.legitDomains.length) addHosts(service, [host]);
    // Otherwise the page just saved would be reported as an imitation of itself.
    if (!matchesAny(host, service.legitDomains)) {
      throw new Error(t('errNotLoginHost', host, service.name));
    }
    addHosts(service, hosts);
    addCapture(service, capture, url);
    return t('savedFor', service.name);
  });
}
