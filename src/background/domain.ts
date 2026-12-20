import { isIpAddress } from '../shared/hostname.ts';
import { getCachedDomain, setCachedDomain } from '../shared/storage.ts';
import type { DomainInfo, Settings } from '../shared/types.ts';
import { firstCertificate } from './ct.ts';
import { suffixInfo } from './lists.ts';
import { rdapLookup } from './rdap.ts';

const inflight = new Map<string, Promise<DomainInfo>>();

/**
 * Collects registration data for the registrable domain of `hostname`.
 * Network lookups happen only when `allowNetwork` is true (the caller gates
 * them on login-like pages, so we do not leak the whole browsing history).
 */
export async function domainInfo(hostname: string, settings: Settings, allowNetwork: boolean): Promise<DomainInfo> {
  const s = await suffixInfo(hostname);
  const registrableDomain = s.registrableDomain ?? hostname;
  const base: DomainInfo = {
    registrableDomain,
    sharedPlatform: s.privateSuffix,
    createdAt: null,
    createdAtSource: null,
    registrar: null,
    rdapStatus: 'skipped',
    fetchedAt: Date.now(),
  };
  // On a shared platform the age of e.g. pages.dev says nothing about the site.
  if (isIpAddress(hostname) || s.privateSuffix || !s.registrableDomain) return base;

  const cached = await getCachedDomain(registrableDomain);
  if (cached) return { ...cached, sharedPlatform: s.privateSuffix };
  if (!allowNetwork || settings.localOnly) return base;

  let p = inflight.get(registrableDomain);
  if (!p) {
    p = (async () => {
      const info = { ...base };
      if (settings.rdap) {
        const r = await rdapLookup(registrableDomain);
        info.rdapStatus = r.status;
        info.createdAt = r.createdAt;
        info.registrar = r.registrar;
        if (r.createdAt) info.createdAtSource = 'rdap';
      }
      if (!info.createdAt && settings.certificateTransparency) {
        const ct = await firstCertificate(registrableDomain);
        if (ct) {
          info.createdAt = ct.createdAt;
          info.createdAtSource = ct.source;
        }
      }
      info.fetchedAt = Date.now();
      // Do not cache transient failures.
      if (info.rdapStatus !== 'error' || info.createdAt) await setCachedDomain(info);
      return info;
    })().finally(() => inflight.delete(registrableDomain));
    inflight.set(registrableDomain, p);
  }
  return p;
}
