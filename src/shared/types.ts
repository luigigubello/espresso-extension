// Shared types used by the background worker, the content script and the UI.

import type { Language, WarningTexts } from './i18n.ts';

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export interface Finding {
  /** Stable identifier, e.g. "domain.young". */
  id: string;
  severity: Severity;
  /** Points added to the risk score. Negative values lower the score. */
  weight: number;
  /** Explanation for everybody: no jargon. */
  plain: string;
  /** The same with the technical details, for the advanced view. */
  message: string;
}

export type VerdictLevel = 'safe' | 'unknown' | 'suspicious' | 'dangerous';

export interface Verdict {
  url: string;
  hostname: string;
  level: VerdictLevel;
  score: number;
  findings: Finding[];
  analyzedAt: number;
  /** True when the user trusts this site. */
  falsePositive: boolean;
  /** Host of the login form, when it is in a frame of another site. */
  frameHost: string | null;
  /** True while network lookups are still running: a second verdict will follow. */
  pending: boolean;
  /** For the content script, in the same language as the findings. */
  texts: WarningTexts;
}

/** A site that the user trusts after a false alarm. */
export interface TrustedSite {
  /** Full hostname, or a pair of page and frame (see trustKey()). */
  key: string;
  trustedAt: number | null;
  /** What Espresso had noticed at that moment: shows why, and helps to calibrate the weights. */
  score: number | null;
  findings: Array<Pick<Finding, 'id' | 'weight' | 'plain'>>;
}

/** Signals collected by the content script from the DOM. */
export interface PageSignals {
  url: string;
  title: string;
  hasPasswordField: boolean;
  hasLoginForm: boolean;
  /** Hostnames that forms submit to (action attribute). */
  formActionHosts: string[];
  /** Hostnames of scripts, images, stylesheets and favicons loaded by the page. */
  resourceHosts: string[];
  /** Rendered (innerText) page text, normalised and truncated. */
  text: string;
  /** What its buttons say, normalised: "continue with microsoft". */
  buttons: string[];
  inlineScripts: string[];
  externalScriptUrls: string[];
  /** Same-origin external scripts read from the HTTP cache, without a request. */
  cachedScripts: Array<{ url: string; code: string }>;
  hasTurnstile: boolean;
}

export interface ScriptReport {
  /** Its code is made unreadable, or it decodes a text and runs it. */
  obfuscated: boolean;
  /** It looks for robots and sends them away from the page. */
  cloaking: boolean;
  exfiltration: string[];
  antiDebug: number;
}

export interface VisualReference {
  id: string;
  /** Visual fingerprint, base64 (see fingerprint.ts). */
  print: string;
  /** Its logo, base64 (see logo.ts). Missing in older references and where it was not found. */
  logo?: string;
  capturedAt: number;
  sourceUrl: string;
  /** Window size in CSS pixels when it was taken. */
  viewport: { width: number; height: number };
  /** The page asked only for the password. Missing in older references. */
  passwordStep?: boolean;
}

export interface ProtectedService {
  id: string;
  name: string;
  /** Hostnames (and their subdomains) where this login is legitimate. */
  legitDomains: string[];
  /** Words that indicate the page impersonates this brand. */
  brandKeywords: string[];
  /**
   * The name is on many honest pages (links to profiles, terms of a captcha):
   * only the title of a page counts as using it.
   */
  titleOnly?: boolean;
  /** CDN hosts that serve this brand's login assets. */
  assetHosts: string[];
  references: VisualReference[];
  builtin: boolean;
  /** For a built-in service, the lists of the version that saved it: tells what the user changed. */
  shipped?: { legitDomains: string[]; brandKeywords: string[] };
}

/** "system" follows the browser, which follows the device. */
export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  /** Empty to follow the browser. */
  language: Language | '';
  theme: Theme;
  /** Show scores, thresholds and calibration in the popup and in the settings. */
  advancedView: boolean;
  /** The user has read how to add a login page: do not explain it again. */
  knowsHowToAdd: boolean;
  /** Ids of the services on from the start that the user does not want. */
  removedServices: string[];
  /** Ids of the services of the community that the user added. */
  communityServices: string[];
  /** "Local only" mode: the extension makes no network request. Enforced in background/net.ts. */
  localOnly: boolean;
  /** In enhanced mode, skip the weekly download of the lists. */
  disableListUpdates: boolean;
  rdap: boolean;
  certificateTransparency: boolean;
  /** Re-download external scripts from the background to inspect them. */
  fetchExternalScripts: boolean;
  visualMatching: boolean;
  /** Capture the real login page automatically when the user visits a legit domain. */
  autoEnrollReferences: boolean;
  /** Similarity in [0,1] above which a screenshot counts as a match. */
  visualThreshold: number;
  suspiciousScore: number;
  dangerousScore: number;
}

/** A genuine login page measured as if it were unknown (calibration). */
export interface Sample {
  /** Without parameters, which may identify the user. */
  page: string;
  host: string;
  viewport: { width: number; height: number };
  score: number;
  level: VerdictLevel;
  findings: Array<{ id: string; weight: number }>;
  /** The most similar login of another service. */
  closest: { service: string; similarity: number } | null;
  /** Visual fingerprint, base64. */
  print: string;
}

export interface DomainInfo {
  registrableDomain: string;
  /** True if the hostname sits under a shared hosting suffix (PSL private section). */
  sharedPlatform: string | null;
  createdAt: number | null;
  createdAtSource: 'rdap' | 'crt.sh' | 'certspotter' | null;
  registrar: string | null;
  rdapStatus: 'ok' | 'unsupported-tld' | 'not-found' | 'error' | 'skipped';
  fetchedAt: number;
}

export interface NavigationInfo {
  requestId: string;
  chain: string[];
  cloudflare: boolean;
  cloudflareChallenge: boolean;
  server: string | null;
  updatedAt: number;
}
