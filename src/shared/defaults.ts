import type { Settings } from './types.ts';

export const DEFAULT_SETTINGS: Settings = {
  language: '',
  theme: 'system',
  advancedView: false,
  knowsHowToAdd: false,
  removedServices: [],
  communityServices: [],
  localOnly: false,
  disableListUpdates: false,
  rdap: true,
  certificateTransparency: true,
  fetchExternalScripts: true,
  visualMatching: true,
  autoEnrollReferences: true,
  visualThreshold: 0.82,
  suspiciousScore: 35,
  dangerousScore: 65,
};

/** Popular URL shorteners and redirectors abused in phishing chains. */
export const SHORTENERS = [
  'bit.ly',
  'tinyurl.com',
  't.co',
  'is.gd',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'ow.ly',
  'buff.ly',
  'rebrand.ly',
  't.ly',
  'qrco.de',
  's.id',
  'lnkd.in',
];

/**
 * Small built-in allowlist used until the Tranco list is downloaded.
 * Registrable domains only.
 */
export const BUILTIN_ALLOWLIST = [
  'google.com', 'youtube.com', 'facebook.com', 'instagram.com', 'wikipedia.org',
  'amazon.com', 'amazon.it', 'apple.com', 'microsoft.com', 'live.com', 'office.com',
  'microsoftonline.com', 'github.com', 'gitlab.com', 'linkedin.com', 'reddit.com',
  'x.com', 'twitter.com', 'netflix.com', 'paypal.com', 'ebay.com', 'ebay.it',
  'mozilla.org', 'cloudflare.com', 'dropbox.com', 'zoom.us', 'whatsapp.com',
  'telegram.org', 'stackoverflow.com', 'npmjs.com', 'duckduckgo.com', 'bing.com',
  'yahoo.com', 'outlook.com', 'sharepoint.com', 'onedrive.com', 'gov.it', 'poste.it', 'repubblica.it', 'corriere.it', 'n8n.io',
];

/** Text that often appears on credential phishing pages (lowercase, multilingual). */
export const PHISHING_PHRASES = [
  'verify your identity',
  'verify your account',
  'confirm your identity',
  'your session has expired',
  'session expired',
  'unusual sign-in activity',
  'your account will be suspended',
  'your password expires',
  'password expires today',
  'shared a document with you',
  'shared a file with you',
  'view document',
  'secure document',
  'to view this document, sign in',
  'sign in to view',
  'mailbox is full',
  'storage is full',
  'verifica la tua identità',
  'conferma la tua identità',
  'la tua sessione è scaduta',
  'il tuo account verrà sospeso',
  'ha condiviso un documento',
  'accedi per visualizzare',
  'casella di posta piena',
];
