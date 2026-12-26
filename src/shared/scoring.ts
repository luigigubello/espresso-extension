// Turns raw signals into findings and a verdict. Pure, so it is unit tested.

import { SHORTENERS } from './defaults.ts';
import { findKeywords, findPhrases } from './heuristics.ts';
import { PHISHING_PHRASES } from './defaults.ts';
import { findLookalike, hostnameOf, isIpAddress, matchesAny, matchesDomain } from './hostname.ts';
import { trustHolds } from './trust.ts';
import type {
  DomainInfo,
  Finding,
  NavigationInfo,
  PageSignals,
  ProtectedService,
  ScriptReport,
  Settings,
  TrustedSite,
  Verdict,
  VerdictLevel,
} from './types.ts';

export interface VisualMatch {
  serviceId: string;
  serviceName: string;
  similarity: number;
}

/** A frame of another site that contains the login form. */
export interface FrameInfo {
  host: string;
  registrableDomain: string | null;
  inAllowlist: boolean;
  domain: DomainInfo | null;
}

export interface AnalysisInput {
  url: string;
  hostname: string;
  registrableDomain: string | null;
  /** The page together with the login forms in its frames (see mergeSignals()). */
  page: PageSignals | null;
  frame: FrameInfo | null;
  /** Name of the service whose official login is shown in a frame. */
  officialFrame: string | null;
  scripts: ScriptReport[];
  domain: DomainInfo | null;
  navigation: NavigationInfo | null;
  inAllowlist: boolean;
  inPhishingFeed: boolean;
  visual: VisualMatch | null;
  services: ProtectedService[];
  settings: Settings;
  /** The entry of the user's list for this site, if any. */
  trusted: TrustedSite | null;
  now: number;
}

const DAY = 24 * 60 * 60 * 1000;

export function isLoginLike(page: PageSignals): boolean {
  return page.hasPasswordField || page.hasLoginForm;
}

export function legitServicesFor(host: string, services: readonly ProtectedService[]): ProtectedService[] {
  return services.filter((s) => matchesAny(host, s.legitDomains));
}

/** The part of an address that imitates a service, if any. */
function imitation(
  site: { host: string; registrableDomain: string | null; popular: boolean; domain: DomainInfo | null },
  service: ProtectedService,
): string | null {
  if (site.popular || isIpAddress(site.host)) return null;
  const platform = site.domain?.sharedPlatform;
  // Other subdomains of the brand's own domains do not imitate the brand.
  if (!platform && site.registrableDomain && service.legitDomains.some((l) => matchesDomain(l, site.registrableDomain!))) return null;
  // Drop the suffix, which the site owner does not choose (.com, .github.io).
  const suffix = platform ?? site.host.slice(site.host.lastIndexOf('.') + 1);
  const name = site.host.endsWith(`.${suffix}`) ? site.host.slice(0, -suffix.length - 1) : site.host;
  return findLookalike(name, service.brandKeywords);
}

export function evaluate(input: AnalysisInput): Verdict {
  const f: Finding[] = [];
  /** `plain` is for everybody, `message` adds the details for the advanced view. */
  const add = (id: string, severity: Finding['severity'], weight: number, plain: string, message = plain) =>
    f.push({ id, severity, weight, plain, message });

  const host = input.hostname;
  const legit = legitServicesFor(host, input.services);
  const page = input.page;
  const loginLike = !!page && isLoginLike(page);
  const frame = legit.length ? null : input.frame;
  // The fame of a site does not cover a login that somebody else shows on it.
  const popular = input.inAllowlist && (!frame || frame.inAllowlist);

  if (legit.length) {
    add('service.legit', 'info', -100, `This is an official ${legit.map((s) => s.name).join(', ')} address.`, `Official ${legit.map((s) => s.name).join(', ')} domain.`);
  }

  const falsePositive = !!input.trusted && trustHolds(input.trusted, input.inPhishingFeed);
  if (input.inPhishingFeed) {
    const since = !!input.trusted && !falsePositive;
    add(
      'feed.listed',
      'critical',
      100,
      since ? 'You trusted this site, but it has been reported as phishing since then.' : 'This site was already reported as phishing.',
      `This site is in a public phishing feed${since ? ', and was not when you trusted it' : ''}.`,
    );
  }

  // --- Domain -------------------------------------------------------------
  if (isIpAddress(host) && loginLike) add('domain.ip', 'high', 30, 'The address is a number instead of a name. Real login pages do not do that.', 'Login page served from a bare IP address.');
  if (/^xn--|\.xn--/.test(host)) add('domain.punycode', 'medium', 15, 'The address contains unusual letters that can imitate others.', 'Hostname uses punycode (possible look-alike characters).');

  // Both the address that the user sees and the one that gets the password.
  const sites = [
    { host, registrableDomain: input.registrableDomain, popular: input.inAllowlist, domain: input.domain },
    ...(frame ? [{ ...frame, popular: frame.inAllowlist }] : []),
  ];
  if (loginLike && !legit.length) {
    for (const s of input.services) {
      const part = sites.map((site) => imitation(site, s)).find(Boolean);
      if (part) add(`domain.lookalike.${s.id}`, 'high', 30, `The address imitates ${s.name} ("${part}").`);
    }
  }
  const platform = sites.map((site) => site.domain?.sharedPlatform).find(Boolean);
  if (platform && loginLike) {
    add('domain.shared-platform', 'medium', 15, `The page is on ${platform}, where anyone can publish a site.`, `Login page hosted on a shared platform (${platform}).`);
  }
  const d = sites
    .map((site) => site.domain)
    .filter((x) => !!x?.createdAt)
    .sort((x, y) => y!.createdAt! - x!.createdAt!)[0];
  if (d?.createdAt) {
    const ageDays = Math.floor((input.now - d.createdAt) / DAY);
    const src = `${d.registrableDomain}, ${d.createdAtSource === 'rdap' ? 'registration date' : `first certificate (${d.createdAtSource})`}`;
    if (ageDays < 7) add('domain.very-young', 'high', 40, `This site is brand new: ${ageDays} day(s) old.`, `Domain is ${ageDays} day(s) old (${src}).`);
    else if (ageDays < 30) add('domain.young', 'medium', 25, `This site is very new: ${ageDays} days old.`, `Domain is ${ageDays} days old (${src}).`);
    else if (ageDays < 180) add('domain.recent', 'low', 8, `This site is only about ${Math.round(ageDays / 30)} months old.`, `Domain is about ${Math.round(ageDays / 30)} months old (${src}).`);
  }

  if (popular && !legit.length) {
    add('domain.popular', 'info', -25, 'This is a well-known site.', 'Domain is among the most visited websites.');
  }

  // --- Network --------------------------------------------------------------
  const nav = input.navigation;
  if (nav) {
    if (nav.cloudflare) add('net.cloudflare', 'info', 3, 'The site hides where it is hosted, like many honest ones.', 'Served through Cloudflare (hides the real hosting).');
    const hops = nav.chain.map(hostnameOf).filter((h): h is string => !!h);
    const distinct = new Set(hops);
    if (hops.slice(0, -1).some((h) => matchesAny(h, SHORTENERS))) {
      add('net.shortener', 'low', 10, 'You came here through a shortened link, which hides the real address.', 'Reached through a URL shortener.');
    }
    if (distinct.size >= 3) add('net.redirect-chain', 'low', 10, 'The link passed through several other sites before this one.', `Redirect chain across ${distinct.size} hosts.`);
  }

  // --- Page -----------------------------------------------------------------
  if (page) {
    if (page.hasTurnstile && loginLike) {
      add('page.turnstile-login', 'medium', 15, 'There is an "I am not a robot" check in front of the login, as on many phishing pages.', 'Captcha gate in front of a login form (common in phishing kits).');
    }
    if (frame && loginLike) {
      add('page.login-frame', 'low', 10, `The login form belongs to another site (${frame.host}), shown inside this page.`, `Login form in a frame from another site (${frame.host}).`);
    }
    if (input.officialFrame) {
      add('page.official-frame', 'info', 0, `The login form is the official one of ${input.officialFrame}, shown inside this page.`);
    }
    const foreignAction = page.formActionHosts.filter((h) => h !== host && !matchesAny(h, legit.flatMap((s) => s.legitDomains)));
    if (loginLike && foreignAction.length) {
      add('page.form-foreign-action', 'low', 10, `What you type is sent to another site (${foreignAction[0]}).`, `Form submits to another host (${foreignAction[0]}).`);
    }
    const phrases = findPhrases(page.text, PHISHING_PHRASES);
    if (phrases.length && loginLike) {
      add('page.phrases', 'low', 5 + 5 * Math.min(phrases.length, 3), `The page uses a phrase typical of phishing: "${phrases[0]}".`, `Typical lure text: "${phrases[0]}".`);
    }
    if (!legit.length && loginLike) {
      let mentioned = false;
      for (const s of input.services) {
        const assets = page.resourceHosts.filter((h) => matchesAny(h, s.assetHosts));
        if (assets.length) {
          add(`brand.assets.${s.id}`, 'high', 35, `The page uses pieces of the ${s.name} login, but this is not a ${s.name} site.`, `Loads ${s.name} login assets (${assets[0]}) on a non-${s.name} domain.`);
        }
        const kw = findKeywords(`${page.title} ${page.text}`, s.brandKeywords);
        // Only once: "Continue with Google, Apple, Facebook" is on many honest pages.
        if (kw.length && !mentioned) add(`brand.text.${s.id}`, 'medium', 15, `The page mentions ${s.name}, but this is not the ${s.name} login that Espresso knows.`, `Mentions ${s.name} next to a login form.`);
        mentioned ||= kw.length > 0;
      }
    }
  }

  // --- Scripts --------------------------------------------------------------
  const obf = input.scripts.reduce((m, s) => Math.max(m, s.obfuscationScore), 0);
  if (obf >= 0.6) add('js.obfuscated', 'medium', 20, 'The page hides what its code does.', 'Heavily obfuscated JavaScript.');
  else if (obf >= 0.35) add('js.obfuscated-light', 'low', 8, 'The page hides part of what its code does.', 'Partially obfuscated JavaScript.');
  const antiBot = [...new Set(input.scripts.flatMap((s) => s.antiBot))];
  if (antiBot.length) add('js.anti-bot', 'medium', 20, 'The page checks whether a security tool is looking at it.', `Checks for automated browsers (${antiBot.join(', ')}).`);
  const exfil = [...new Set(input.scripts.flatMap((s) => s.exfiltration))];
  if (exfil.includes('telegram bot api') || exfil.includes('discord webhook')) {
    add('js.exfil-chat', 'high', 40, 'The page can send what you type to a private chat, as phishing pages do.', 'Sends data to a Telegram bot or Discord webhook.');
  }
  if (exfil.includes('ip geolocation') && loginLike) add('js.geo', 'low', 8, 'The page looks up where you are.', 'Looks up the visitor IP geolocation.');
  if (exfil.includes('form-to-email service') && loginLike) add('js.form-mail', 'medium', 15, 'What you type is sent to somebody by e-mail.', 'Login form posts to a form-to-email service.');
  if (input.scripts.some((s) => s.antiDebug >= 3)) add('js.anti-debug', 'low', 8, 'The page tries to stop people from inspecting it.', 'Tries to block developer tools.');

  // --- Visual -------------------------------------------------------------
  if (input.visual && !legit.length) {
    const pct = Math.round(input.visual.similarity * 100);
    add('visual.match', 'critical', 70, `This page looks like the ${input.visual.serviceName} login, but this is not a ${input.visual.serviceName} site.`, `Looks like the ${input.visual.serviceName} login page (${pct}% similar) but this is not a ${input.visual.serviceName} domain.`);
  }

  const score = Math.max(0, f.reduce((s, x) => s + x.weight, 0));
  let level: VerdictLevel;
  if (falsePositive) level = 'safe';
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
    falsePositive,
    frameHost: frame?.host ?? null,
    pending: false,
  };
}
