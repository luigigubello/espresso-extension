import { mergeSignals, trustKey } from '../shared/frames.ts';
import { hostnameOf } from '../shared/hostname.ts';
import { analyzeScript } from '../shared/heuristics.ts';
import type { TabMessage } from '../shared/messages.ts';
import { evaluate, isLoginLike, legitServicesFor, type AnalysisInput, type FrameInfo, type VisualMatch } from '../shared/scoring.ts';
import {
  getLoginFrameIds,
  getNavigation,
  getServices,
  getSettings,
  getTrustedSites,
  setVerdict,
} from '../shared/storage.ts';
import type { DomainInfo, PageSignals, ScriptReport, Settings, Verdict } from '../shared/types.ts';
import { domainInfo } from './domain.ts';
import { loginFrames } from './frames.ts';
import { asUnknown, enroll } from './learn.ts';
import { isAllowlisted, isInPhishingFeed, suffixInfo } from './lists.ts';
import { fetchText } from './net.ts';
import { bestVisualMatch, captureLogins } from './screenshot.ts';

const MAX_EXTERNAL_SCRIPTS = 18; // 6 for each of the first documents, see mergeSignals()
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
    chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).catch(() => {});
    await tellFrames(tabId, { type: 'guard-passwords', on: verdict.level === 'dangerous' });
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

/** To every frame that has shown a login. Nobody waits for the answers. */
export async function tellFrames(tabId: number, message: TabMessage): Promise<void> {
  for (const frameId of await getLoginFrameIds(tabId)) chrome.tabs.sendMessage(tabId, message, { frameId }).catch(() => {});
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
  const [settings, allServices, trustedSites, suffix, navigation] = await Promise.all([
    getSettings(),
    getServices(),
    getTrustedSites(),
    suffixInfo(hostname),
    getNavigation(tabId),
  ]);
  const official = legitServicesFor(hostname, allServices);
  const measuring = asUnknown.has(tabId);
  const services = measuring ? allServices.filter((s) => !official.includes(s)) : allServices;
  const legit = measuring ? [] : official;
  const inAllowlist = await isAllowlisted(suffix.registrableDomain);

  // The official login of a service, shown inside another page, takes care of
  // itself: the page cannot read it. Everything else counts as part of the page.
  const allFrames = await loginFrames(tabId, hostname);
  const officialFrames = allFrames.filter((f) => legitServicesFor(f.host, services).length);
  const frames = legit.length ? allFrames : allFrames.filter((f) => !officialFrames.includes(f));
  const page = mergeSignals(signals, frames);
  const foreign = frames.find((f) => f.foreign);
  const frame = foreign ? await describeFrame(foreign.host, settings) : null;

  let visual: VisualMatch | null = null;
  if (settings.visualMatching && isLoginLike(page) && (!legit.length || settings.autoEnrollReferences)) {
    const captures = await captureLogins(tabId, frames.map((f) => f.frameId));
    if (legit.length) {
      // A form of another site inside an official page says nothing about its look.
      const own = captures.find((c) => !frames.some((f) => f.foreign && f.frameId === c.frameId));
      if (own) await enroll(own, url, legit);
    } else {
      for (const c of captures) {
        const match = bestVisualMatch(c.print, services, settings.visualThreshold);
        if (match && match.similarity > (visual?.similarity ?? 0)) visual = match;
      }
    }
  }

  const listed = await Promise.all([
    isInPhishingFeed(url, inAllowlist),
    ...frames.map(async (f) => isInPhishingFeed(f.signals.url, await isAllowlisted((await suffixInfo(f.host)).registrableDomain))),
  ]);
  return {
    url,
    hostname,
    registrableDomain: suffix.privateSuffix ? hostname : suffix.registrableDomain,
    page,
    frame,
    officialFrame: legit.length ? null : (officialFrames.flatMap((f) => legitServicesFor(f.host, services))[0]?.name ?? null),
    scripts: [
      ...page.inlineScripts.map((code, i) => analyzeScript(code, `inline #${i + 1}`)),
      ...page.cachedScripts.map((s) => analyzeScript(s.code, s.url)),
    ],
    domain: await domainInfo(hostname, settings, false),
    navigation,
    inAllowlist,
    inPhishingFeed: listed.includes(true),
    visual,
    services,
    settings,
    trusted: trustedSites.find((s) => s.key === trustKey(hostname, frame?.host ?? null)) ?? null,
    now: Date.now(),
  };
}

async function describeFrame(host: string, settings: Settings): Promise<FrameInfo> {
  const suffix = await suffixInfo(host);
  return {
    host,
    registrableDomain: suffix.privateSuffix ? host : suffix.registrableDomain,
    inAllowlist: await isAllowlisted(suffix.registrableDomain),
    domain: await domainInfo(host, settings, false),
  };
}

/** The lookups that could add something to a local analysis, or null if there are none. */
function pendingLookups(input: AnalysisInput): (() => Promise<Pick<AnalysisInput, 'domain' | 'frame' | 'scripts' | 'now'>>) | null {
  const { hostname, settings, page, frame, services, inAllowlist } = input;
  if (settings.localOnly || !page || !isLoginLike(page) || legitServicesFor(hostname, services).length) return null;

  // RDAP and Certificate Transparency only for sites that are not popular.
  const unknown = (popular: boolean, d: DomainInfo | null) => !popular && d?.rdapStatus === 'skipped' && !d.sharedPlatform;
  const domain = unknown(inAllowlist, input.domain) || (!!frame && unknown(frame.inAllowlist, frame.domain));
  const cached = new Set(page.cachedScripts.map((s) => s.url));
  const urls = settings.fetchExternalScripts ? page.externalScriptUrls.filter((u) => !cached.has(u)) : [];
  if (!domain && !urls.length) return null;

  return async () => {
    const [info, frameInfo, scripts] = await Promise.all([
      domainInfo(hostname, settings, !inAllowlist),
      frame && domainInfo(frame.host, settings, !frame.inAllowlist),
      analyzeExternalScripts(urls),
    ]);
    return { domain: info, frame: frame && { ...frame, domain: frameInfo }, scripts: [...input.scripts, ...scripts], now: Date.now() };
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
