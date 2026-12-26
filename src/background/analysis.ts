import { compareHashSets } from '../shared/dhash.ts';
import { hostnameOf } from '../shared/hostname.ts';
import { analyzeScript } from '../shared/heuristics.ts';
import type { TabMessage } from '../shared/messages.ts';
import { evaluate, legitServicesFor, type VisualMatch } from '../shared/scoring.ts';
import {
  getFalsePositives,
  getNavigation,
  getServices,
  getSettings,
  saveServices,
  setVerdict,
} from '../shared/storage.ts';
import type { PageSignals, ProtectedService, ScriptReport, Verdict } from '../shared/types.ts';
import { domainInfo } from './domain.ts';
import { isAllowlisted, isInPhishingFeed, suffixInfo } from './lists.ts';
import { fetchText } from './net.ts';
import { bestVisualMatch, captureTabHashes } from './screenshot.ts';

const MAX_EXTERNAL_SCRIPTS = 6;
const MAX_REFERENCES_PER_SERVICE = 8;
const running = new Map<number, Promise<Verdict>>();
const scriptCache = new Map<string, ScriptReport>();

export function analyzeTab(tabId: number, signals: PageSignals): Promise<Verdict> {
  // Chain analyses of the same tab so results arrive in order.
  const prev = running.get(tabId) ?? Promise.resolve(null);
  const next = prev.catch(() => null).then(() => doAnalyze(tabId, signals));
  running.set(tabId, next);
  next.finally(() => {
    if (running.get(tabId) === next) running.delete(tabId);
  });
  return next;
}

async function analyzeExternalScripts(urls: string[]): Promise<ScriptReport[]> {
  const out: ScriptReport[] = [];
  for (const url of urls.slice(0, MAX_EXTERNAL_SCRIPTS)) {
    const cached = scriptCache.get(url);
    if (cached) {
      out.push(cached);
      continue;
    }
    try {
      const report = analyzeScript(await fetchText(url, 8000, 1_500_000), url);
      if (scriptCache.size > 200) scriptCache.clear();
      scriptCache.set(url, report);
      out.push(report);
    } catch {
      // network errors are not a signal
    }
  }
  return out;
}

async function doAnalyze(tabId: number, signals: PageSignals): Promise<Verdict> {
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url ?? signals.url;
  const hostname = hostnameOf(url) ?? '';
  const [settings, services, falsePositives, suffix, navigation] = await Promise.all([
    getSettings(),
    getServices(),
    getFalsePositives(),
    suffixInfo(hostname),
    getNavigation(tabId),
  ]);
  const registrableDomain = suffix.privateSuffix ? hostname : suffix.registrableDomain;
  const legit = legitServicesFor(hostname, services);
  const loginLike = signals.hasPasswordField || signals.hasLoginForm;
  const [inAllowlist, inPhishingFeed] = await Promise.all([
    isAllowlisted(suffix.registrableDomain),
    isInPhishingFeed(hostname),
  ]);

  // External lookups only for login-like pages that are neither official nor popular.
  const allowNetwork = loginLike && !legit.length && !inAllowlist;
  const domain = await domainInfo(hostname, settings, allowNetwork);

  const scripts = signals.inlineScripts.map((code, i) => analyzeScript(code, `inline #${i + 1}`));
  scripts.push(...signals.cachedScripts.map((s) => analyzeScript(s.code, s.url)));
  if (!settings.localOnly && settings.fetchExternalScripts && loginLike && !legit.length) {
    const cached = new Set(signals.cachedScripts.map((s) => s.url));
    scripts.push(...(await analyzeExternalScripts(signals.externalScriptUrls.filter((u) => !cached.has(u)))));
  }

  let visual: VisualMatch | null = null;
  if (settings.visualMatching && loginLike) {
    if (legit.length) {
      if (settings.autoEnrollReferences) await maybeEnroll(tabId, url, legit, services);
    } else if (services.some((s) => s.references.length)) {
      const capture = await captureTabHashes(tabId);
      if (capture) visual = bestVisualMatch(capture.hashes, services, settings.visualThreshold);
    }
  }

  const verdict = evaluate({
    url,
    hostname,
    registrableDomain,
    page: signals,
    scripts,
    domain,
    navigation,
    inAllowlist,
    inPhishingFeed,
    visual,
    services,
    settings,
    falsePositive: falsePositives.includes(hostname),
    now: Date.now(),
  });

  await setVerdict(tabId, verdict);
  await updateBadge(tabId, verdict);
  const msg: TabMessage = { type: 'verdict', verdict };
  chrome.tabs.sendMessage(tabId, msg).catch(() => {});
  return verdict;
}

/** Stores a reference screenshot when the user is on the real login page. */
async function maybeEnroll(
  tabId: number,
  url: string,
  legit: ProtectedService[],
  services: ProtectedService[],
): Promise<void> {
  const capture = await captureTabHashes(tabId);
  if (!capture) return;
  let changed = false;
  for (const s of legit) {
    const svc = services.find((x) => x.id === s.id)!;
    if (svc.references.some((r) => compareHashSets(r.hashes, capture.hashes) > 0.97)) continue;
    svc.references.push({
      id: crypto.randomUUID(),
      hashes: capture.hashes,
      capturedAt: Date.now(),
      sourceUrl: new URL(url).origin + new URL(url).pathname,
      viewport: capture.viewport,
    });
    // Keep the most recent references.
    svc.references = svc.references.slice(-MAX_REFERENCES_PER_SERVICE);
    changed = true;
  }
  if (changed) await saveServices(services);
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
  const capture = await captureTabHashes(tabId);
  if (!capture) throw new Error('Could not take a screenshot of this tab.');

  const services = await getServices();
  let svc = serviceId ? services.find((s) => s.id === serviceId) : undefined;
  if (!svc) {
    const name = serviceName.trim().slice(0, 60);
    if (!name) throw new Error('Service name is required.');
    svc = {
      id: crypto.randomUUID(),
      name,
      legitDomains: [],
      brandKeywords: [name.toLowerCase()],
      assetHosts: [],
      references: [],
      builtin: false,
    };
    services.push(svc);
  }
  const domains = new Set([...svc.legitDomains, ...legitDomains.map((d) => d.trim().toLowerCase()).filter(Boolean)]);
  if (!domains.size) domains.add(host);
  svc.legitDomains = [...domains];
  svc.references.push({
    id: crypto.randomUUID(),
    hashes: capture.hashes,
    capturedAt: Date.now(),
    sourceUrl: new URL(url).origin + new URL(url).pathname,
    viewport: capture.viewport,
  });
  svc.references = svc.references.slice(-MAX_REFERENCES_PER_SERVICE);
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
