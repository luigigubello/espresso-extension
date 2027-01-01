// Turns raw signals into findings and a verdict. Pure, so it is unit tested.

import { SHORTENERS } from './defaults.ts';
import { findKeywords, findKeywordsOutside, findPhrases } from './heuristics.ts';
import { PHISHING_PHRASES } from './defaults.ts';
import { findLookalike, hostnameOf, isIpAddress, isLocalAddress, matchesAny, matchesDomain } from './hostname.ts';
import { days, months, t, warningTexts } from './i18n.ts';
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
import { LOGO_WEIGHT, LOOK_WEIGHT, type VisualMatch } from './visual.ts';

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
    const names = legit.map((s) => s.name).join(', ');
    add('service.legit', 'info', -100, t('fLegit', names), t('fLegitDetails', names));
  }

  // --- Domain -------------------------------------------------------------
  if (/^xn--|\.xn--/.test(host)) add('domain.punycode', 'medium', 15, t('fPunycode'), t('fPunycodeDetails'));

  // Both the address that the user sees and the one that gets the password.
  const sites = [
    { host, registrableDomain: input.registrableDomain, popular: input.inAllowlist, domain: input.domain },
    ...(frame ? [{ ...frame, popular: frame.inAllowlist }] : []),
  ];
  if (loginLike && !legit.length) {
    for (const s of input.services) {
      const part = sites.map((site) => imitation(site, s)).find(Boolean);
      // Only once: services may share a name or a keyword.
      if (part && !f.some((x) => x.id.startsWith('domain.lookalike.'))) add(`domain.lookalike.${s.id}`, 'high', 30, t('fLookalike', s.name, part));
    }
  }
  const platform = sites.map((site) => site.domain?.sharedPlatform).find(Boolean);
  if (platform && loginLike) {
    add('domain.shared-platform', 'medium', 15, t('fPlatform', platform), t('fPlatformDetails', platform));
  }
  const d = sites
    .map((site) => site.domain)
    .filter((x) => !!x?.createdAt)
    .sort((x, y) => y!.createdAt! - x!.createdAt!)[0];
  if (d?.createdAt) {
    const ageDays = Math.floor((input.now - d.createdAt) / DAY);
    const src = `${d.registrableDomain}, ${d.createdAtSource === 'rdap' ? t('registrationDate') : t('firstCertificate', d.createdAtSource ?? '')}`;
    if (ageDays < 7) add('domain.very-young', 'high', 40, t('fVeryYoung', days(ageDays)), t('fYoungDetails', days(ageDays), src));
    else if (ageDays < 30) add('domain.young', 'medium', 25, t('fYoung', days(ageDays)), t('fYoungDetails', days(ageDays), src));
    else if (ageDays < 180) add('domain.recent', 'low', 8, t('fRecent', months(Math.round(ageDays / 30))), t('fRecentDetails', months(Math.round(ageDays / 30)), src));
  }

  if (popular && !legit.length) {
    add('domain.popular', 'info', -25, t('fPopular'), t('fPopularDetails'));
  }

  // --- Network --------------------------------------------------------------
  const nav = input.navigation;
  if (nav) {
    if (nav.cloudflare) add('net.cloudflare', 'info', 3, t('fCloudflare'), t('fCloudflareDetails'));
    const hops = nav.chain.map(hostnameOf).filter((h): h is string => !!h);
    const distinct = new Set(hops);
    if (hops.slice(0, -1).some((h) => matchesAny(h, SHORTENERS))) {
      add('net.shortener', 'low', 10, t('fShortener'), t('fShortenerDetails'));
    }
    if (distinct.size >= 3) add('net.redirect-chain', 'low', 10, t('fRedirects'), t('fRedirectsDetails', distinct.size));
  }

  // --- Page -----------------------------------------------------------------
  if (page) {
    if (page.hasTurnstile && loginLike) {
      add('page.turnstile-login', 'medium', 15, t('fTurnstile'), t('fTurnstileDetails'));
    }
    if (frame && loginLike) {
      add('page.login-frame', 'low', 10, t('fFrame', frame.host), t('fFrameDetails', frame.host));
    }
    if (input.officialFrame) {
      add('page.official-frame', 'info', 0, t('fOfficialFrame', input.officialFrame));
    }
    const foreignAction = page.formActionHosts.filter((h) => h !== host && !matchesAny(h, legit.flatMap((s) => s.legitDomains)));
    if (loginLike && foreignAction[0]) {
      add('page.form-foreign-action', 'low', 10, t('fForeignForm', foreignAction[0]), t('fForeignFormDetails', foreignAction[0]));
    }
    const phrases = findPhrases(page.text, PHISHING_PHRASES);
    if (phrases[0] && loginLike) {
      add('page.phrases', 'low', 5 + 5 * Math.min(phrases.length, 3), t('fPhrases', phrases[0]), t('fPhrasesDetails', phrases[0]));
    }
    if (!legit.length && loginLike) {
      let mentioned = false;
      for (const s of input.services) {
        const assets = page.resourceHosts.filter((h) => matchesAny(h, s.assetHosts));
        if (assets[0] && !f.some((x) => x.id.startsWith('brand.assets.'))) {
          add(`brand.assets.${s.id}`, 'high', 35, t('fAssets', s.name), t('fAssetsDetails', s.name, assets[0]));
        }
        // A short word may be anywhere in a text.
        const inText = s.titleOnly ? [] : s.brandKeywords.filter((k) => k.length >= 5);
        const kw = [...findKeywords(page.title, s.brandKeywords), ...findKeywordsOutside(page.text, page.buttons, inText)];
        // Only once: an honest page may name many of them.
        if (kw.length && !mentioned) add(`brand.text.${s.id}`, 'medium', 15, t('fBrand', s.name), t('fBrandDetails', s.name));
        mentioned ||= kw.length > 0;
      }
    }
  }

  // --- Scripts --------------------------------------------------------------
  if (loginLike && input.scripts.some((s) => s.obfuscated)) add('js.obfuscated', 'medium', 20, t('fObfuscated'), t('fObfuscatedDetails'));
  if (loginLike && input.scripts.some((s) => s.cloaking)) add('js.cloaking', 'medium', 20, t('fCloaking'), t('fCloakingDetails'));
  const exfil = [...new Set(input.scripts.flatMap((s) => s.exfiltration))];
  if (exfil.includes('ip geolocation') && loginLike) add('js.geo', 'low', 8, t('fGeo'), t('fGeoDetails'));
  if (exfil.includes('telegram bot') && loginLike) add('js.exfil-chat', 'high', 40, t('fExfil'), t('fExfilDetails'));
  if (exfil.includes('form-to-email service') && loginLike) add('js.form-mail', 'medium', 15, t('fFormMail'), t('fFormMailDetails'));
  if (input.scripts.some((s) => s.antiDebug >= 3)) add('js.anti-debug', 'low', 8, t('fAntiDebug'), t('fAntiDebugDetails'));

  // --- Visual -------------------------------------------------------------
  if (input.visual && !legit.length) {
    const { serviceName: name, similarity, look, logo } = input.visual;
    const pct = Math.round(similarity * 100);
    if (look === 'same') add('visual.match', 'critical', LOOK_WEIGHT.same, t('fVisual', name), t('fVisualDetails', name, pct));
    if (look === 'recoloured') add('visual.recoloured', 'high', LOOK_WEIGHT.recoloured, t('fRecoloured', name), t('fRecolouredDetails', name));
    if (look === 'form') add('visual.form', 'info', LOOK_WEIGHT.form, t('fForm', name), t('fFormDetails', name, pct));
    if (logo) add('visual.logo', 'high', LOGO_WEIGHT, t('fLogo', name), t('fLogoDetails', name));
  }

  // The login of a router or of a NAS has an address like this too. But a false
  // Wi-Fi network can show there a copy of a service.
  const imitates = f.some((x) => /^(?:brand|visual)\./.test(x.id) && x.weight > 0);
  if (isIpAddress(host) && loginLike && (imitates || !isLocalAddress(host))) add('domain.ip', 'high', 30, t('fIp'), t('fIpDetails'));

  const score = Math.max(0, f.reduce((s, x) => s + x.weight, 0));
  let level: VerdictLevel;
  const falsePositive = !!input.trusted;
  if (falsePositive || legit.length) level = 'safe';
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
    texts: warningTexts(),
  };
}
