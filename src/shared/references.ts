// How the logins of the built-in services look, shipped with the extension.

import references from '../../data/builtin-references.json' with { type: 'json' };
import type { ProtectedService } from './types.ts';

export function builtinReferences(service: ProtectedService): typeof references {
  return service.builtin ? references.filter((r) => r.service === service.id) : [];
}
