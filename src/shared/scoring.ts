// Turns raw signals into findings and a verdict. Pure, so it is unit tested.

import { SHORTENERS } from './defaults.ts';
import { findKeywords, findPhrases } from './heuristics.ts';
import { PHISHING_PHRASES } from './defaults.ts';
import { findLookalike, hostnameOf, isIpAddress, matchesAny, matchesDomain } from './hostname.ts';
import type {
  DomainInfo,
  Finding,
  NavigationInfo,
  PageSignals,
  ProtectedService,
  ScriptReport,
  Settings,
  Verdict,
  VerdictLevel,
} from './types.ts';

export interface VisualMatch {
  serviceId: string;
  serviceName: string;
  similarity: number;
}

export interface AnalysisInput {
  url: string;
  hostname: string;
  registrableDomain: string | null;
  page: PageSignals | null;
  scripts: ScriptReport[];
  domain: DomainInfo | null;
  navigation: NavigationInfo | null;
  inAllowlist: boolean;
  inPhishingFeed: boolean;
  visual: VisualMatch | null;
  services: ProtectedService[];
  settings: Settings;
  falsePositive: boolean;
  now: number;
}

const DAY = 24 * 60 * 60 * 1000;

export function isLoginLike(page: PageSignals): boolean {
  return page.hasPasswordField || page.hasLoginForm;
}

export function legitServicesFor(host: string, services: readonly ProtectedService[]): ProtectedService[] {
  return services.filter((s) => matchesAny(host, s.legitDomains));
}

export function evaluate(input: AnalysisInput): Verdict {
  const f: Finding[] = [];
  const add = (id: string, severity: Finding['severity'], weight: number, message: string) =>
    f.push({ id, severity, weight, message });

  const host = input.hostname;
  const legit = legitServicesFor(host, input.services);
  const page = input.page;
  const loginLike = !!page && isLoginLike(page);

  if (legit.length) {
    add('service.legit', 'info', -100, `Official ${legit.map((s) => s.name).join(', ')} domain.`);
  }

  if (input.inPhishingFeed) add('feed.listed', 'critical', 100, 'This site is in a public phishing feed.');

  // --- Domain -------------------------------------------------------------
  if (isIpAddress(host) && loginLike) add('domain.ip', 'high', 30, 'Login page served from a bare IP address.');
  if (/^xn--|\.xn--/.test(host)) add('domain.punycode', 'medium', 15, 'Hostname uses punycode (possible look-alike characters).');

  const d = input.domain;
  if (loginLike && !legit.length && !input.inAllowlist && !isIpAddress(host)) {
    // Drop the suffix, which the site owner does not choose (.com, .github.io).
    const suffix = d?.sharedPlatform ?? host.slice(host.lastIndexOf('.') + 1);
    const name = host.endsWith(`.${suffix}`) ? host.slice(0, -suffix.length - 1) : host;
    for (const s of input.services) {
      // Other subdomains of the brand's own domains do not imitate the brand.
      const own = !d?.sharedPlatform && !!input.registrableDomain && s.legitDomains.some((l) => matchesDomain(l, input.registrableDomain!));
      const part = own ? null : findLookalike(name, s.brandKeywords);
      if (part) add(`domain.lookalike.${s.id}`, 'high', 30, `The address imitates ${s.name} ("${part}").`);
    }
  }
  if (d?.sharedPlatform && loginLike) {
    add('domain.shared-platform', 'medium', 15, `Login page hosted on a shared platform (${d.sharedPlatform}).`);
  }
  if (d?.createdAt) {
    const ageDays = Math.floor((input.now - d.createdAt) / DAY);
    const src = d.createdAtSource === 'rdap' ? 'registration date' : `first certificate (${d.createdAtSource})`;
    if (ageDays < 7) add('domain.very-young', 'high', 40, `Domain is ${ageDays} day(s) old (${src}).`);
    else if (ageDays < 30) add('domain.young', 'medium', 25, `Domain is ${ageDays} days old (${src}).`);
    else if (ageDays < 180) add('domain.recent', 'low', 8, `Domain is about ${Math.round(ageDays / 30)} months old (${src}).`);
  }

  if (input.inAllowlist && !legit.length) {
    add('domain.popular', 'info', -25, 'Domain is among the most visited websites.');
  }

  // --- Network --------------------------------------------------------------
  const nav = input.navigation;
  if (nav) {
    if (nav.cloudflare) add('net.cloudflare', 'info', 3, 'Served through Cloudflare (hides the real hosting).');
    const hops = nav.chain.map(hostnameOf).filter((h): h is string => !!h);
    const distinct = new Set(hops);
    if (hops.slice(0, -1).some((h) => matchesAny(h, SHORTENERS))) {
      add('net.shortener', 'low', 10, 'Reached through a URL shortener.');
    }
    if (distinct.size >= 3) add('net.redirect-chain', 'low', 10, `Redirect chain across ${distinct.size} hosts.`);
  }

  // --- Page -----------------------------------------------------------------
  if (page) {
    if (page.hasTurnstile && loginLike) {
      add('page.turnstile-login', 'medium', 15, 'Captcha gate in front of a login form (common in phishing kits).');
    }
    const foreignAction = page.formActionHosts.filter((h) => h !== host && !matchesAny(h, legit.flatMap((s) => s.legitDomains)));
    if (loginLike && foreignAction.length) {
      add('page.form-foreign-action', 'low', 10, `Form submits to another host (${foreignAction[0]}).`);
    }
    const phrases = findPhrases(page.text, PHISHING_PHRASES);
    if (phrases.length && loginLike) {
      add('page.phrases', 'low', 5 + 5 * Math.min(phrases.length, 3), `Typical lure text: "${phrases[0]}".`);
    }
    if (!legit.length && loginLike) {
      let mentioned = false;
      for (const s of input.services) {
        const assets = page.resourceHosts.filter((h) => matchesAny(h, s.assetHosts));
        if (assets.length) {
          add(`brand.assets.${s.id}`, 'high', 35, `Loads ${s.name} login assets (${assets[0]}) on a non-${s.name} domain.`);
        }
        const kw = findKeywords(`${page.title} ${page.text}`, s.brandKeywords);
        // Only once: "Continue with Google, Apple, Facebook" is on many honest pages.
        if (kw.length && !mentioned) add(`brand.text.${s.id}`, 'medium', 15, `Mentions ${s.name} next to a login form.`);
        mentioned ||= kw.length > 0;
      }
    }
  }

  // --- Scripts --------------------------------------------------------------
  const obf = input.scripts.reduce((m, s) => Math.max(m, s.obfuscationScore), 0);
  if (obf >= 0.6) add('js.obfuscated', 'medium', 20, 'Heavily obfuscated JavaScript.');
  else if (obf >= 0.35) add('js.obfuscated-light', 'low', 8, 'Partially obfuscated JavaScript.');
  const antiBot = [...new Set(input.scripts.flatMap((s) => s.antiBot))];
  if (antiBot.length) add('js.anti-bot', 'medium', 20, `Checks for automated browsers (${antiBot.join(', ')}).`);
  const exfil = [...new Set(input.scripts.flatMap((s) => s.exfiltration))];
  if (exfil.includes('telegram bot api') || exfil.includes('discord webhook')) {
    add('js.exfil-chat', 'high', 40, 'Sends data to a Telegram bot or Discord webhook.');
  }
  if (exfil.includes('ip geolocation') && loginLike) add('js.geo', 'low', 8, 'Looks up the visitor IP geolocation.');
  if (exfil.includes('form-to-email service') && loginLike) add('js.form-mail', 'medium', 15, 'Login form posts to a form-to-email service.');
  if (input.scripts.some((s) => s.antiDebug >= 3)) add('js.anti-debug', 'low', 8, 'Tries to block developer tools.');

  // --- Visual -------------------------------------------------------------
  if (input.visual && !legit.length) {
    const pct = Math.round(input.visual.similarity * 100);
    add('visual.match', 'critical', 70, `Looks like the ${input.visual.serviceName} login page (${pct}% similar) but this is not a ${input.visual.serviceName} domain.`);
  }

  const score = Math.max(0, f.reduce((s, x) => s + x.weight, 0));
  let level: VerdictLevel;
  if (input.falsePositive) level = 'safe';
  else if (legit.length && !input.inPhishingFeed) level = 'safe';
  else if (score >= input.settings.dangerousScore) level = 'dangerous';
  else if (score >= input.settings.suspiciousScore) level = 'suspicious';
  else if (loginLike) level = 'unknown';
  else level = 'safe';

  f.sort((a, b) => b.weight - a.weight);
  return {
    url: input.url,
    hostname: host,
    level,
    score,
    findings: f,
    analyzedAt: input.now,
    falsePositive: input.falsePositive,
    pending: false,
  };
}
