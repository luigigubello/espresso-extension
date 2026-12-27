// How the logins of the built-in services look, shipped with the extension.

import references from '../../data/builtin-references.json' with { type: 'json' };
import type { ProtectedService } from './types.ts';

export interface BuiltinReference {
  service: string;
  page: string;
  viewport: { width: number; height: number };
  print: string;
  /** Only where it differs from those of the other references of the service. */
  logo?: string;
}

export function builtinReferences(service: ProtectedService): BuiltinReference[] {
  return service.builtin ? (references as BuiltinReference[]).filter((r) => r.service === service.id) : [];
}
