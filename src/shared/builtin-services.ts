// The files of services/official and services/community, one for each service. Node
// reads them here; in the extension, scripts/build.mjs puts the result in place of
// this file.

import { readdirSync, readFileSync } from 'node:fs';
import type { ServiceFile, ServiceReference } from './service-file.ts';

export type KnownService = Omit<ServiceFile, 'references'> & {
  /** Proposed by other people: off until the user adds it. */
  community: boolean;
};

const all = ['official', 'community'].flatMap((group) => {
  const folder = new URL(`../../services/${group}/`, import.meta.url);
  const names = readdirSync(folder).filter((f) => f.endsWith('.json')).sort();
  return names.map((f) => ({ id: f.slice(0, -5), community: group === 'community', file: JSON.parse(readFileSync(new URL(f, folder), 'utf8')) as ServiceFile }));
});

/** By id, which is the name of the file. */
export const SERVICES: Readonly<Record<string, KnownService>> = Object.fromEntries(all.map(({ id, community, file: { references, ...rest } }) => [id, { ...rest, community }]));

/** How they look: apart, because it is large and most pages do not need it. */
export const REFERENCES: Readonly<Record<string, ServiceReference[]>> = Object.fromEntries(all.map(({ id, file }) => [id, file.references]));
