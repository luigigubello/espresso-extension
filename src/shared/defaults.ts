import type { ProtectedService, Settings } from './types.ts';

export const DEFAULT_SETTINGS: Settings = {
  language: '',
  advancedView: false,
  knowsHowToAdd: false,
  removedServices: [],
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

export const DEFAULT_SERVICES: ProtectedService[] = [
  {
    id: 'microsoft',
    name: 'Microsoft',
    // Hosts where Microsoft credentials are legitimately typed. Keep this list
    // tight: broad entries such as office.com or live.com would also cover
    // forms.office.com or onedrive.live.com, where anyone can publish content.
    legitDomains: [
      'login.microsoftonline.com',
      'login.microsoft.com',
      'login.live.com',
      'login.windows.net',
      'account.microsoft.com',
      'account.live.com',
      'www.office.com',
      'outlook.live.com',
      'outlook.office.com',
      'outlook.office365.com',
    ],
    brandKeywords: [
      'microsoft',
      'office 365',
      'office365',
      'microsoft 365',
      'outlook',
      'onedrive',
      'sharepoint',
    ],
    assetHosts: [
      'aadcdn.msauth.net',
      'aadcdn.msftauth.net',
      'aadcdn.msauthimages.net',
      'aadcdn.msftauthimages.net',
      'logincdn.msauth.net',
      'logincdn.msftauth.net',
    ],
    references: [],
    builtin: true,
  },
  {
    id: 'google',
    name: 'Google',
    legitDomains: ['accounts.google.com'],
    brandKeywords: ['google'],
    titleOnly: true,
    assetHosts: [],
    references: [],
    builtin: true,
  },
  {
    id: 'netflix',
    name: 'Netflix',
    legitDomains: ['www.netflix.com'],
    brandKeywords: ['netflix'],
    titleOnly: true,
    assetHosts: ['assets.nflxext.com'],
    references: [],
    builtin: true,
  },
  {
    id: 'spotify',
    name: 'Spotify',
    legitDomains: ['accounts.spotify.com'],
    brandKeywords: ['spotify'],
    titleOnly: true,
    assetHosts: ['accounts.scdn.co'],
    references: [],
    builtin: true,
  },
  // Not facebook.com: apps.facebook.com shows apps of other people.
  {
    id: 'facebook',
    name: 'Facebook',
    legitDomains: ['www.facebook.com', 'm.facebook.com', 'web.facebook.com'],
    brandKeywords: ['facebook'],
    titleOnly: true,
    assetHosts: [],
    references: [],
    builtin: true,
  },
  {
    id: 'instagram',
    name: 'Instagram',
    legitDomains: ['www.instagram.com'],
    brandKeywords: ['instagram'],
    titleOnly: true,
    assetHosts: [],
    references: [],
    builtin: true,
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    legitDomains: ['www.tiktok.com'],
    brandKeywords: ['tiktok'],
    titleOnly: true,
    assetHosts: [],
    references: [],
    builtin: true,
  },
];

/** Where to learn how the login of a built-in service looks. */
export const LOGIN_PAGES: Readonly<Record<string, string>> = {
  microsoft: 'https://login.microsoftonline.com/',
  google: 'https://accounts.google.com/',
  netflix: 'https://www.netflix.com/login',
  spotify: 'https://accounts.spotify.com/login',
  facebook: 'https://www.facebook.com/login',
  instagram: 'https://www.instagram.com/accounts/login/',
  tiktok: 'https://www.tiktok.com/login/phone-or-email/email',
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
