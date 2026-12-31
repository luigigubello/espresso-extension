// Adding protected services. Pure, used by the background and by the settings.

import { REFERENCES, SERVICES, type KnownService } from './builtin-services.ts';
import { hostnameOf, isIpAddress, matchesAny, matchesDomain } from './hostname.ts';
import { t } from './i18n.ts';
import type { ServiceReference } from './service-file.ts';
import type { ProtectedService, Settings } from './types.ts';

/** Every service that ships with the extension. */
export const BUILTIN_SERVICES: ProtectedService[] = Object.entries(SERVICES).map(([id, { name, legitDomains, brandKeywords, titleOnly, assetHosts }]) => ({
  id,
  name,
  legitDomains,
  brandKeywords,
  ...(titleOnly && { titleOnly }),
  assetHosts,
  references: [],
  builtin: true,
  shipped: { legitDomains, brandKeywords },
}));

/** Those that are on from the start. */
export const DEFAULT_SERVICES: ProtectedService[] = BUILTIN_SERVICES.filter((s) => !SERVICES[s.id]!.community);

/** What the user chose about the services that ship with the extension, by id. */
export type Choice = Pick<Settings, 'removedServices' | 'communityServices'>;
const NO_CHOICE: Choice = { removedServices: [], communityServices: [] };

/** How the login of a built-in service looks, shipped with the extension. */
export function builtinReferences(service: ProtectedService): ServiceReference[] {
  return (service.builtin && REFERENCES[service.id]) || [];
}

/** The list of this version, with what the user had added to that of an older one or taken away. */
function merged(now: readonly string[], shipped: readonly string[], user: readonly string[]): string[] {
  const added = user.filter((v) => !shipped.includes(v));
  const removed = shipped.filter((v) => !user.includes(v));
  return [...new Set([...now.filter((v) => !removed.includes(v)), ...added])];
}

/**
 * Built-in services first, as they are in this version: a correction to a file in
 * services/ must reach everybody, above all when it takes an address away. What
 * the user changed or learned stays, also in a service that they had added by hand
 * before it was built in.
 * Those of the community are there only if the user added them.
 */
export function withBuiltins(stored: readonly ProtectedService[], choice = NO_CHOICE, all = BUILTIN_SERVICES, known: Readonly<Record<string, Pick<KnownService, 'community'>>> = SERVICES): ProtectedService[] {
  const rest = [...stored];
  const take = (match: (s: ProtectedService) => boolean) => {
    const i = rest.findIndex(match);
    return i < 0 ? undefined : rest.splice(i, 1)[0];
  };
  const builtins = all.flatMap((d) => {
    const saved = take((s) => s.builtin && s.id === d.id);
    if (known[d.id]!.community ? !choice.communityServices.includes(d.id) : choice.removedServices.includes(d.id)) return [];
    const service = structuredClone(d);
    if (saved) {
      const shipped = saved.shipped ?? d;
      const hosts = merged(d.legitDomains, shipped.legitDomains, saved.legitDomains);
      if (hosts.length) service.legitDomains = hosts; // the only one that the user kept may be gone
      service.brandKeywords = merged(d.brandKeywords, shipped.brandKeywords, saved.brandKeywords);
      service.references = saved.references;
      return service;
    }
    const own = take((s) => !s.builtin && sameName(s.name, d.name));
    if (own) {
      addHosts(service, own.legitDomains);
      service.references = own.references;
    }
    return service;
  });
  return [...builtins, ...rest.filter((s) => !s.builtin)]; // without those no longer built in
}

/** For the search in the settings: every word must be in the name, in an address or in a keyword. */
export function findServices(query: string, all: readonly ProtectedService[] = BUILTIN_SERVICES): ProtectedService[] {
  const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = plain(query).split(/\s+/).filter(Boolean);
  const found = all.filter((s) => {
    const text = plain([s.name, ...s.legitDomains, ...s.brandKeywords].join(' '));
    return words.every((w) => text.includes(w));
  });
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** Names that a person would read as the same. */
export function sameName(a: string, b: string): boolean {
  const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
  return plain(a) === plain(b);
}

/** Accepts what people paste: a full address or just a hostname. */
export function parseLoginUrl(text: string): string | null {
  const t = text.trim();
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  // Chromium takes "two words" as a hostname, with the space escaped.
  return /^([a-z0-9._-]+|\[[0-9a-f:.]+\])$/.test(hostnameOf(url) ?? '') ? new URL(url).href : null;
}

/**
 * A name alone must not make a page official for a service that exists: whoever
 * adds a fake "Microsoft" page would call it Microsoft.
 */
export function refuseTakenName(services: readonly ProtectedService[], name: string, host: string, registrableDomain: string | null): void {
  const same = services.find((s) => sameName(s.name, name));
  if (!same?.legitDomains.length || matchesAny(host, same.legitDomains)) return;
  const sameSite = !!registrableDomain && !isIpAddress(host) && same.legitDomains.some((d) => matchesDomain(d, registrableDomain));
  if (same.builtin || !sameSite) throw new Error(t('errOtherHost', host, same.name));
}

/** The service that the login on `host` belongs to, or a new one with this name. */
export function serviceToLearn(services: ProtectedService[], name: string, host: string, registrableDomain: string | null): ProtectedService {
  // Whatever its name: it may be a company login by Microsoft.
  const official = services.find((s) => matchesAny(host, s.legitDomains));
  if (official) return official;
  refuseTakenName(services, name, host, registrableDomain);
  return addService(services, name, []);
}

/**
 * Adds the hosts to the service with this name, or to a new one appended to
 * `services`. Asking twice for the same name must not create a duplicate.
 */
export function addService(services: ProtectedService[], serviceName: string, hosts: readonly string[]): ProtectedService {
  const name = serviceName.trim().slice(0, 60);
  if (!name) throw new Error(t('errNoName'));
  let service = services.find((s) => sameName(s.name, name));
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
