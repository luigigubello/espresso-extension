// Hostname helpers.

export function hostnameOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

/** True if `host` equals `domain` or is a subdomain of it. */
export function matchesDomain(host: string, domain: string): boolean {
  const d = domain.toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
  return host === d || host.endsWith(`.${d}`);
}

export function matchesAny(host: string, domains: readonly string[]): boolean {
  return domains.some((d) => matchesDomain(host, d));
}

/** Characters commonly swapped in look-alike names. */
const CONFUSABLES: Array<[RegExp, string]> = [
  [/0/g, 'o'], [/1/g, 'l'], [/3/g, 'e'], [/4/g, 'a'], [/5/g, 's'], [/rn/g, 'm'], [/vv/g, 'w'],
];

function skeleton(s: string): string {
  return CONFUSABLES.reduce((acc, [re, to]) => acc.replace(re, to), s);
}

/** True if the strings differ by at most one insertion, deletion, substitution or adjacent swap. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return short.slice(i) === long.slice(i + 1);
  }
  const swapped = a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  return swapped || a.slice(i + 1) === b.slice(i + 1);
}

/**
 * Returns the part of the hostname that imitates one of the names, if any:
 * "microsoft-login.example", "rnicrosoft.example", "micros0ft.example".
 * Short names are skipped, they would match by chance.
 */
export function findLookalike(name: string, brands: readonly string[]): string | null {
  const parts = name.toLowerCase().split(/[.-]/).filter(Boolean);
  for (const brand of brands) {
    const b = skeleton(brand.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (b.length < 6) continue;
    for (const part of parts) {
      const p = skeleton(part);
      if (p.includes(b) || (b.length >= 7 && withinOneEdit(p, b))) return part;
    }
  }
  return null;
}

export function isIpAddress(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');
}

/** An address of the local network, which a router, a NAS or a printer may have. */
export function isLocalAddress(host: string): boolean {
  return isIpAddress(host) && /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?(?:::1\]?$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:))/i.test(host);
}
