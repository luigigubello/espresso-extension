// Adding protected services. Pure, used by the background and by the settings.

import { DEFAULT_SERVICES } from './defaults.ts';
import { hostnameOf, isIpAddress, matchesAny, matchesDomain } from './hostname.ts';
import { t } from './i18n.ts';
import type { ProtectedService } from './types.ts';

/**
 * Built-in services first, including those added after the user installed the
 * extension. One that the user had already added by hand keeps what it learned.
 * Not those that the user removed, by id.
 */
export function withBuiltins(stored: readonly ProtectedService[], removed: readonly string[] = []): ProtectedService[] {
  const rest = [...stored];
  const take = (match: (s: ProtectedService) => boolean) => {
    const i = rest.findIndex(match);
    return i < 0 ? undefined : rest.splice(i, 1)[0];
  };
  const builtins = DEFAULT_SERVICES.flatMap((d) => {
    const known = take((s) => s.id === d.id);
    if (removed.includes(d.id)) return [];
    if (known) return known;
    const service = structuredClone(d);
    const own = take((s) => !s.builtin && s.name.toLowerCase() === d.name.toLowerCase());
    if (own) {
      addHosts(service, own.legitDomains);
      service.references = own.references;
    }
    return service;
  });
  return [...builtins, ...rest];
}

/** Accepts what people paste: a full address or just a hostname. */
export function parseLoginUrl(text: string): string | null {
  const t = text.trim();
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  // Chromium takes "two words" as a hostname, with the space escaped.
  return /^([a-z0-9._-]+|\[[0-9a-f:.]+\])$/.test(hostnameOf(url) ?? '') ? new URL(url).href : null;
}

/**
 * The service that the login on `host` belongs to, or a new one with this name.
 * A name alone must not make a page official for a service that exists: whoever
 * adds a fake "Microsoft" page would call it Microsoft.
 */
export function serviceToLearn(services: ProtectedService[], name: string, host: string, registrableDomain: string | null): ProtectedService {
  // Whatever its name: it may be a company login by Microsoft.
  const official = services.find((s) => matchesAny(host, s.legitDomains));
  if (official) return official;
  const same = services.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
  const sameSite = !!registrableDomain && !isIpAddress(host) && !!same?.legitDomains.some((d) => matchesDomain(d, registrableDomain));
  if (same?.legitDomains.length && (same.builtin || !sameSite)) throw new Error(t('errOtherHost', host, same.name));
  return addService(services, name, []);
}

/**
 * Adds the hosts to the service with this name, or to a new one appended to
 * `services`. Asking twice for the same name must not create a duplicate.
 */
export function addService(services: ProtectedService[], serviceName: string, hosts: readonly string[]): ProtectedService {
  const name = serviceName.trim().slice(0, 60);
  if (!name) throw new Error(t('errNoName'));
  let service = services.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (!service) {
    service = {
      id: crypto.randomUUID(),
      name,
      legitDomains: [],
      // A very short name ("x") would be found in any text.
      brandKeywords: name.length >= 4 ? [name.toLowerCase()] : [],
      assetHosts: [],
      references: [],
      builtin: false,
    };
    services.push(service);
  }
  addHosts(service, hosts);
  return service;
}

export function addHosts(service: ProtectedService, hosts: readonly string[]): void {
  const clean = hosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
  service.legitDomains = [...new Set([...service.legitDomains, ...clean])];
}
