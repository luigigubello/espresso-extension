// Certificate Transparency fallback for the domain age: the first certificate
// ever logged for a domain. This is an approximation: re-registered or
// drop-caught domains keep the certificate history of the previous owner.

import { fetchJson } from './net.ts';

interface CrtShEntry {
  not_before?: string;
  entry_timestamp?: string;
}

interface CertSpotterIssuance {
  not_before?: string;
}

export function earliestCrtSh(entries: CrtShEntry[]): number | null {
  let min = Infinity;
  for (const e of entries) {
    const t = Date.parse(`${e.not_before ?? e.entry_timestamp ?? ''}Z`.replace(/ZZ$/, 'Z'));
    if (Number.isFinite(t) && t < min) min = t;
  }
  return Number.isFinite(min) ? min : null;
}

export function earliestCertSpotter(issuances: CertSpotterIssuance[]): number | null {
  let min = Infinity;
  for (const i of issuances) {
    const t = Date.parse(i.not_before ?? '');
    if (Number.isFinite(t) && t < min) min = t;
  }
  return Number.isFinite(min) ? min : null;
}

export async function firstCertificate(
  domain: string,
): Promise<{ createdAt: number; source: 'crt.sh' | 'certspotter' } | null> {
  try {
    const entries = await fetchJson<CrtShEntry[]>(
      `https://crt.sh/?q=${encodeURIComponent(domain)}&output=json`,
      12000,
    );
    const t = earliestCrtSh(entries);
    if (t) return { createdAt: t, source: 'crt.sh' };
  } catch {
    // crt.sh is often slow or down: fall through to Cert Spotter.
  }
  try {
    // Without an API key Cert Spotter has a small hourly quota per IP. The
    // first page is ordered from the oldest issuance.
    const issuances = await fetchJson<CertSpotterIssuance[]>(
      `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&include_subdomains=true`,
      8000,
    );
    const t = earliestCertSpotter(issuances);
    if (t) return { createdAt: t, source: 'certspotter' };
  } catch {
    // ignore
  }
  return null;
}
