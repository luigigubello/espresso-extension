// Learns how the real login pages look: by opening them on request, when the
// user saves the current page, and by itself when the user signs in as usual.

import { hostnameOf, matchesAny } from '../shared/hostname.ts';
import { legitServicesFor } from '../shared/scoring.ts';
import { addHosts, addService, serviceNameFor } from '../shared/services.ts';
import { editServices, getLoginFrameIds, getServices, getVerdict } from '../shared/storage.ts';
import { encode } from '../shared/fingerprint.ts';
import type { ProtectedService, Sample, Verdict } from '../shared/types.ts';
import { suffixInfo } from './lists.ts';
import { loginFrames } from './frames.ts';
import { bestVisualMatch, captureLogins, locateLogins, newReference, serviceSimilarity, type CaptureResult } from './screenshot.ts';

/** Room for both layouts of both steps, in a few versions (language, theme). */
const MAX_REFERENCES_PER_SERVICE = 12;
/** A new screenshot this close to an existing reference adds nothing. */
const ALREADY_KNOWN = 0.97;

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const FORM_TIMEOUT = 25_000;
const VERDICT_TIMEOUT = 8000;
/** Longer: a measure is only useful with the slow lookups included. */
const MEASURE_TIMEOUT = 45_000;

/** Tabs opened by the calibration, where even official logins are analysed as unknown. */
export const asUnknown = new Set<number>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function addCapture(service: ProtectedService, capture: CaptureResult, url: string): void {
  if (serviceSimilarity(capture.print, service) >= ALREADY_KNOWN) return;
  service.references = [...service.references, newReference(capture, url)].slice(-MAX_REFERENCES_PER_SERVICE);
}

/** Called on every visit to an official login page, so it also learns the password step. */
export async function enroll(capture: CaptureResult, url: string, legit: readonly ProtectedService[]): Promise<void> {
  const isNew = (s: ProtectedService) => serviceSimilarity(capture.print, s) < ALREADY_KNOWN;
  if (!legit.some(isNew)) return;
  const ids = new Set(legit.map((s) => s.id));
  await editServices((services) => {
    for (const s of services) if (ids.has(s.id)) addCapture(s, capture, url);
  });
}

/**
 * Opens a login page in a window of its own, as wide as a computer or a phone,
 * saves how it looks and closes it. Returns a message for the user.
 */
export async function learnLogin(address: string, phone: boolean): Promise<string> {
  const { tabId, close } = await openPage(address, phone ? PHONE : DESKTOP);
  try {
    const capture = await waitForLogin(tabId);
    if (phone && capture.viewport.width >= 600) throw new Error('The window could not be made as narrow as a phone.');
    const url = (await chrome.tabs.get(tabId)).url ?? address;
    const host = hostnameOf(url);
    if (!host) throw new Error('This is not a web page.');
    await refuseSuspicious(tabId, host);
    const { registrableDomain, publicSuffix } = await suffixInfo(host);
    const hosts = await loginHosts(tabId, host, capture);
    const name = await editServices((services) => {
      // The page may belong to a known service, e.g. a company login by Microsoft.
      const service = legitServicesFor(host, services)[0] ?? addService(services, serviceNameFor(registrableDomain ?? host, publicSuffix), []);
      addHosts(service, hosts);
      addCapture(service, capture, url);
      return service.name;
    });
    return `${name} (${host})`;
  } finally {
    await close();
  }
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

async function openPage(url: string, size: { width: number; height: number }): Promise<{ tabId: number; close: () => Promise<void> }> {
  // Android has no windows: there the page opens in a tab, with the phone layout.
  const window = await chrome.windows?.create({ url, type: 'popup', focused: true, ...size }).catch(() => undefined);
  const tabId = window?.tabs?.[0]?.id ?? (await chrome.tabs.create({ url })).id;
  if (tabId === undefined) throw new Error('The page could not be opened.');
  return { tabId, close: () => chrome.tabs.remove(tabId).catch(() => {}) };
}

/** Waits until the login form is there, uncovered and no longer moving. */
async function waitForLogin(tabId: number): Promise<CaptureResult> {
  const deadline = Date.now() + FORM_TIMEOUT;
  let before = '';
  let covered = false;
  while (Date.now() < deadline) {
    await sleep(700);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error('The window was closed before the login form appeared.');
    const frameIds = await getLoginFrameIds(tabId);
    const field = tab.status === 'complete' ? (await locateLogins(tabId, frameIds))[0] : null;
    covered = !!field?.covered;
    const now = field && !covered ? JSON.stringify(field) : '';
    if (now && now === before) {
      const [capture] = await captureLogins(tabId, frameIds);
      if (capture) return capture;
    }
    before = now;
  }
  throw new Error(
    covered
      ? 'Something covers the login form, maybe a cookie notice. Try again and close it when the page opens.'
      : 'No login form appeared. If you are already signed in, sign out and try again.',
  );
}

/** The final verdict, or the early one if the lookups take longer than `timeout`. */
async function waitForVerdict(tabId: number, timeout: number): Promise<Verdict> {
  const deadline = Date.now() + timeout;
  let verdict = await getVerdict(tabId);
  while ((!verdict || verdict.pending) && Date.now() < deadline) {
    await sleep(300);
    verdict = await getVerdict(tabId);
  }
  if (!verdict) throw new Error('The page could not be checked.');
  return verdict;
}

/** Opens a genuine login page and measures it as if it were unknown. Saves nothing. */
export async function measureLogin(address: string, phone: boolean): Promise<Sample> {
  const { tabId, close } = await openPage(address, phone ? PHONE : DESKTOP);
  asUnknown.add(tabId); // the analysis starts later, when the page has loaded
  try {
    const capture = await waitForLogin(tabId);
    const verdict = await waitForVerdict(tabId, MEASURE_TIMEOUT);
    if (verdict.pending) throw new Error('The lookups took too long.');
    const others = (await getServices()).filter((s) => !matchesAny(verdict.hostname, s.legitDomains));
    const closest = bestVisualMatch(capture.print, others, 0);
    const { origin, pathname } = new URL(verdict.url);
    return {
      page: origin + pathname,
      host: verdict.hostname,
      viewport: capture.viewport,
      score: verdict.score,
      level: verdict.level,
      findings: verdict.findings.map(({ id, weight }) => ({ id, weight })),
      closest: closest && { service: closest.serviceName, similarity: closest.similarity },
      print: encode(capture.print),
    };
  } finally {
    asUnknown.delete(tabId);
    await close();
  }
}

/** The address may come from a phishing message: what looks bad must not become official in one click. */
async function refuseSuspicious(tabId: number, host: string): Promise<void> {
  const verdict = await waitForVerdict(tabId, VERDICT_TIMEOUT);
  if (verdict.level === 'suspicious' || verdict.level === 'dangerous') {
    throw new Error(`${host} looks suspicious, so it was not saved. If you are sure that it is genuine, open it and save it from the toolbar popup.`);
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
  if (!host) throw new Error('This page cannot be saved as a reference.');
  const [capture] = await captureLogins(tabId, await getLoginFrameIds(tabId));
  if (!capture) throw new Error('No visible login field on this page, or the screenshot failed.');

  const hosts = await loginHosts(tabId, host, capture);
  return editServices((services) => {
    const existing = serviceId ? services.find((s) => s.id === serviceId) : undefined;
    const service = existing ?? addService(services, serviceName, legitDomains);
    if (existing) addHosts(existing, legitDomains);
    if (!service.legitDomains.length) addHosts(service, [host]);
    // Otherwise the page just saved would be reported as an imitation of itself.
    if (!matchesAny(host, service.legitDomains)) {
      throw new Error(`${host} is not among the login hosts of ${service.name}. Add it only if this is really its official login page.`);
    }
    addHosts(service, hosts);
    addCapture(service, capture, url);
    return `Saved for ${service.name}.`;
  });
}
