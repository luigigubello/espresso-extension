// The sites that the user trusts after a false alarm, with what Espresso had
// noticed at that moment. Pure.

import type { Finding, TrustedSite, Verdict } from './types.ts';

const FEED = 'feed.listed';

/** Reads the list from the storage or from a backup. Older versions saved only the names. */
export function readTrustedSites(value: unknown): TrustedSite[] {
  if (!Array.isArray(value)) return [];
  const sites = new Map<string, TrustedSite>();
  for (const item of value) {
    const site = typeof item === 'string' ? { key: item } : item;
    if (!site || typeof site !== 'object' || typeof site.key !== 'string' || !site.key) continue;
    const findings = Array.isArray(site.findings) ? site.findings : [];
    sites.set(site.key, {
      key: site.key,
      trustedAt: Number.isFinite(site.trustedAt) ? site.trustedAt : null,
      score: Number.isFinite(site.score) ? site.score : null,
      findings: findings
        .filter((f: Partial<Finding> | null) => typeof f?.id === 'string' && Number.isFinite(f.weight) && typeof f.plain === 'string')
        .map(({ id, weight, plain }: Finding) => ({ id, weight, plain })),
    });
  }
  return [...sites.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** `verdict` is the alarm that the user calls false, if it is still known. */
export function trustedSite(key: string, verdict: Verdict | null, now: number): TrustedSite {
  return {
    key: key.toLowerCase(),
    trustedAt: now,
    score: verdict?.score ?? null,
    findings: (verdict?.findings ?? []).map(({ id, weight, plain }) => ({ id, weight, plain })),
  };
}

/**
 * Trust ends when the site is reported as phishing later: it may have been
 * hacked. If it was already reported, the user knew it and trusts it anyway.
 */
export function trustHolds(site: TrustedSite, inPhishingFeed: boolean): boolean {
  return !inPhishingFeed || site.findings.some((f) => f.id === FEED);
}
