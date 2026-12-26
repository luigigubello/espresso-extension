import { hostnameOf, matchesAny } from '../shared/hostname.ts';
import { analyzeScript } from '../shared/heuristics.ts';
import type { TabMessage } from '../shared/messages.ts';
import { evaluate, isLoginLike, legitServicesFor, type AnalysisInput, type VisualMatch } from '../shared/scoring.ts';
import { addHosts, addService } from '../shared/services.ts';
import {
  getFalsePositives,
  getNavigation,
  getServices,
  getSettings,
  saveServices,
  setVerdict,
} from '../shared/storage.ts';
import type { PageSignals, ProtectedService, ScriptReport, Verdict, VisualReference } from '../shared/types.ts';
import { domainInfo } from './domain.ts';
import { isAllowlisted, isInPhishingFeed, suffixInfo } from './lists.ts';
import { fetchText } from './net.ts';
import { bestVisualMatch, captureLogin, newReference, serviceSimilarity, type CaptureResult } from './screenshot.ts';

const MAX_EXTERNAL_SCRIPTS = 6;
const MAX_REFERENCES_PER_SERVICE = 8;
/** A new screenshot this close to an existing reference adds nothing. */
const ALREADY_KNOWN = 0.97;
const queue = new Map<number, Promise<unknown>>();
/** Most recent analysis of each tab: older ones must not overwrite its result. */
const latest = new Map<number, symbol>();
const scriptCache = new Map<string, ScriptReport>();

/**
 * Publishes a verdict from what is already known, then, if there is something to
 * look up, a second one. The user may be typing a password, and the site decides
 * how long some requests take, so the first warning never waits for the network.
 *
 * Returns null if the tab moved on or a newer analysis took over.
 */
export async function analyzeTab(tabId: number, signals: PageSignals): Promise<Verdict | null> {
  const run = Symbol();
  latest.set(tabId, run);
  const publish = async (verdict: Verdict): Promise<Verdict | null> => {
    if (latest.get(tabId) !== run || !(await isStillOn(tabId, verdict.hostname))) return null;
    await setVerdict(tabId, verdict);
    await updateBadge(tabId, verdict);
    const msg: TabMessage = { type: 'verdict', verdict };
    chrome.tabs.sendMessage(tabId, msg).catch(() => {});
    return verdict;
  };

  // One local analysis at a time per tab, because each may take a screenshot.
  // Lookups stay out of the queue: a slow one must not hold up the next analysis.
  const previous = queue.get(tabId) ?? Promise.resolve();
  const local = previous.catch(() => {}).then(() => analyzeLocally(tabId, signals));
  queue.set(tabId, local);
  try {
    const input = await local;
    if (!input) return null;
    const lookups = pendingLookups(input);
    const first = await publish({ ...evaluate(input), pending: !!lookups });
    if (!first || !lookups) return first;
    return await publish(evaluate({ ...input, ...(await lookups()) }));
  } finally {
    if (queue.get(tabId) === local) queue.delete(tabId);
    if (latest.get(tabId) === run) latest.delete(tabId);
  }
}

async function isStillOn(tabId: number, hostname: string): Promise<boolean> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return !!tab && (tab.url === undefined || hostnameOf(tab.url) === hostname);
}

/** Everything that needs no network. */
async function analyzeLocally(tabId: number, signals: PageSignals): Promise<AnalysisInput | null> {
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url ?? signals.url;
  const hostname = hostnameOf(url) ?? '';
  if (hostname !== hostnameOf(signals.url)) return null; // the tab is already on another site
  const [settings, services, falsePositives, suffix, navigation] = await Promise.all([
    getSettings(),
    getServices(),
    getFalsePositives(),
    suffixInfo(hostname),
    getNavigation(tabId),
  ]);
  const legit = legitServicesFor(hostname, services);
  const inAllowlist = await isAllowlisted(suffix.registrableDomain);

  let visual: VisualMatch | null = null;
  if (settings.visualMatching && isLoginLike(signals) && (!legit.length || settings.autoEnrollReferences)) {
    const capture = await captureLogin(tabId);
    if (capture && legit.length) await enroll(capture, url, legit, services);
    else if (capture) visual = bestVisualMatch(capture.print, services, settings.visualThreshold);
  }

  return {
    url,
    hostname,
    registrableDomain: suffix.privateSuffix ? hostname : suffix.registrableDomain,
    page: signals,
    scripts: [
      ...signals.inlineScripts.map((code, i) => analyzeScript(code, `inline #${i + 1}`)),
      ...signals.cachedScripts.map((s) => analyzeScript(s.code, s.url)),
    ],
    domain: await domainInfo(hostname, settings, false),
    navigation,
    inAllowlist,
    inPhishingFeed: await isInPhishingFeed(url, inAllowlist),
    visual,
    services,
    settings,
    falsePositive: falsePositives.includes(hostname),
    now: Date.now(),
  };
}

/** The lookups that could add something to a local analysis, or null if there are none. */
function pendingLookups(input: AnalysisInput): (() => Promise<Pick<AnalysisInput, 'domain' | 'scripts' | 'now'>>) | null {
  const { hostname, settings, page, services, inAllowlist } = input;
  if (settings.localOnly || !page || !isLoginLike(page) || legitServicesFor(hostname, services).length) return null;

  // RDAP and Certificate Transparency only for sites that are not popular.
  const domain = !inAllowlist && input.domain?.rdapStatus === 'skipped' && !input.domain.sharedPlatform;
  const cached = new Set(page.cachedScripts.map((s) => s.url));
  const urls = settings.fetchExternalScripts ? page.externalScriptUrls.filter((u) => !cached.has(u)) : [];
  if (!domain && !urls.length) return null;

  return async () => {
    const [info, scripts] = await Promise.all([domainInfo(hostname, settings, !inAllowlist), analyzeExternalScripts(urls)]);
    return { domain: info, scripts: [...input.scripts, ...scripts], now: Date.now() };
  };
}

async function analyzeExternalScripts(urls: string[]): Promise<ScriptReport[]> {
  const reports = await Promise.all(
    urls.slice(0, MAX_EXTERNAL_SCRIPTS).map(async (url) => {
      const cached = scriptCache.get(url);
      if (cached) return cached;
      try {
        const report = analyzeScript(await fetchText(url, 8000, 1_500_000), url);
        if (scriptCache.size > 200) scriptCache.clear();
        scriptCache.set(url, report);
        return report;
      } catch {
        return null; // network errors are not a signal
      }
    }),
  );
  return reports.filter((r) => r !== null);
}

/** Learns how the real login page looks on this device. */
async function enroll(
  capture: CaptureResult,
  url: string,
  legit: ProtectedService[],
  services: ProtectedService[],
): Promise<void> {
  const missing = legit.filter((s) => serviceSimilarity(capture.print, s) < ALREADY_KNOWN);
  if (!missing.length) return;
  for (const s of missing) addReference(s, newReference(capture, url));
  await saveServices(services);
}

function addReference(service: ProtectedService, ref: VisualReference): void {
  service.references = [...service.references, ref].slice(-MAX_REFERENCES_PER_SERVICE);
}

export async function saveReferenceFromTab(
  tabId: number,
  serviceId: string | null,
  serviceName: string,
  legitDomains: string[],
): Promise<string> {
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url ?? '';
  const host = hostnameOf(url);
  if (!host) throw new Error('This page cannot be saved as a reference.');
  const capture = await captureLogin(tabId);
  if (!capture) throw new Error('No visible login field on this page, or the screenshot failed.');

  const services = await getServices();
  const existing = serviceId ? services.find((s) => s.id === serviceId) : undefined;
  const svc = existing ?? addService(services, serviceName, legitDomains);
  if (existing) addHosts(existing, legitDomains);
  if (!svc.legitDomains.length) addHosts(svc, [host]);
  // Otherwise the page just saved would be reported as an imitation of itself.
  if (!matchesAny(host, svc.legitDomains)) {
    throw new Error(`${host} is not among the login hosts of ${svc.name}. Add it only if this is really its official login page.`);
  }
  addReference(svc, newReference(capture, url));
  await saveServices(services);
  return `Saved a reference for ${svc.name} (${svc.references.length} in total).`;
}

export async function updateBadge(tabId: number, verdict: Verdict | null): Promise<void> {
  const level = verdict?.level;
  const text = level === 'dangerous' ? '!' : level === 'suspicious' ? '?' : '';
  const color = level === 'dangerous' ? '#c62828' : '#ef6c00';
  try {
    await chrome.action.setBadgeText({ tabId, text });
    if (text) await chrome.action.setBadgeBackgroundColor({ tabId, color });
  } catch {
    // tab closed
  }
}
