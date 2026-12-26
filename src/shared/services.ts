// Adding protected services. Pure, used by the background and by the settings.

import { hostnameOf } from './hostname.ts';
import type { ProtectedService } from './types.ts';

/** Accepts what people paste: a full address or just a hostname. */
export function parseLoginUrl(text: string): string | null {
  const t = text.trim();
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  return t && hostnameOf(url) ? new URL(url).href : null;
}

/**
 * Adds the hosts to the service with this name, or to a new one appended to
 * `services`. Asking twice for the same name must not create a duplicate.
 */
export function addService(services: ProtectedService[], serviceName: string, hosts: readonly string[]): ProtectedService {
  const name = serviceName.trim().slice(0, 60);
  if (!name) throw new Error('Service name is required.');
  let service = services.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (!service) {
    service = {
      id: crypto.randomUUID(),
      name,
      legitDomains: [],
      brandKeywords: [name.toLowerCase()],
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
