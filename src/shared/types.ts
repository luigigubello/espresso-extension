// Shared types used by the background worker, the content script and the UI.

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export interface Finding {
  /** Stable identifier, e.g. "domain.young". */
  id: string;
  severity: Severity;
  /** Points added to the risk score. Negative values lower the score. */
  weight: number;
  /** Short human readable explanation. */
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
  /** True when the user marked this hostname as a false positive. */
  falsePositive: boolean;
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
  inlineScripts: string[];
  externalScriptUrls: string[];
  hasTurnstile: boolean;
}

export interface ScriptReport {
  source: string;
  length: number;
  entropy: number;
  obfuscatorIdentifiers: number;
  hexEscapes: number;
  evalLike: number;
  decoders: number;
  longestLine: number;
  base64Blobs: number;
  antiBot: string[];
  exfiltration: string[];
  antiDebug: number;
  /** 0..1, how much this looks like obfuscated code. */
  obfuscationScore: number;
}

export interface VisualReference {
  id: string;
  /** Hex encoded perceptual hashes. */
  hashes: string[];
  capturedAt: number;
  sourceUrl: string;
  viewport: { width: number; height: number };
}

export interface ProtectedService {
  id: string;
  name: string;
  /** Hostnames (and their subdomains) where this login is legitimate. */
  legitDomains: string[];
  /** Words that indicate the page impersonates this brand. */
  brandKeywords: string[];
  /** CDN hosts that serve this brand's login assets. */
  assetHosts: string[];
  references: VisualReference[];
  builtin: boolean;
}

export interface Settings {
  /** When true, no request leaves the browser except the daily list download. */
  localOnly: boolean;
  /** Also disable the daily list download (fully offline). */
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
  listsBaseUrl: string;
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
