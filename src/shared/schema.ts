// A small validator for JSON Schema: the few keywords that the schemas in
// services/schema/ use. No library, because it ships in the extension. Pure.

export interface Schema {
  type?: 'object' | 'array' | 'string' | 'number' | 'boolean';
  const?: unknown;
  properties?: Readonly<Record<string, Schema>>;
  required?: readonly string[];
  additionalProperties?: false;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
}

const KEYWORDS = ['type', 'const', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum'];
const TEXTS = ['$schema', 'title', 'description'];

/** Keywords of a schema that would be ignored here. There must be none. */
export function unsupported(schema: Schema): string[] {
  const own = Object.keys(schema).filter((k) => !KEYWORDS.includes(k) && !TEXTS.includes(k));
  return [...own, ...Object.values(schema.properties ?? {}).flatMap(unsupported), ...(schema.items ? unsupported(schema.items) : [])];
}

function typeOf(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

/** What does not follow the schema, in English. `path` is the place in the file. */
export function schemaProblems(value: unknown, schema: Schema, path = 'the file'): string[] {
  if ('const' in schema && value !== schema.const) return [`${path} must be ${JSON.stringify(schema.const)}`];
  if (schema.type && typeOf(value) !== schema.type) return [`${path} must be of type ${schema.type}`];
  const problems: string[] = [];
  const check = (wrong: boolean, problem: string) => void (wrong && problems.push(`${path} ${problem}`));
  if (typeof value === 'string') {
    check(value.length < (schema.minLength ?? 0), `is shorter than ${schema.minLength} characters`);
    check(value.length > (schema.maxLength ?? Infinity), `is longer than ${schema.maxLength} characters`);
    // Not on a text of any length: it may come from anyone.
    if (!problems.length && schema.pattern) check(value.length > 10_000 || !new RegExp(schema.pattern).test(value), `is not valid: ${JSON.stringify(value.slice(0, 100))}`);
  } else if (typeof value === 'number') {
    check(!(value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity)), `must be from ${schema.minimum} to ${schema.maximum}`);
  } else if (Array.isArray(value)) {
    check(value.length < (schema.minItems ?? 0), `needs at least ${schema.minItems}`);
    check(value.length > (schema.maxItems ?? Infinity), `has more than ${schema.maxItems}`);
    if (problems.length) return problems;
    check(!!schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size < value.length, 'repeats a value');
    if (schema.items) problems.push(...value.flatMap((v, i) => schemaProblems(v, schema.items!, `${path}[${i}]`)));
  } else if (typeof value === 'object' && value !== null) {
    const known = schema.properties ?? {};
    const inside = (key: string) => (path === 'the file' ? key : `${path}.${key}`);
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) problems.push(`${inside(key)} is missing`);
    for (const [key, v] of Object.entries(value)) {
      if (Object.hasOwn(known, key)) problems.push(...schemaProblems(v, known[key]!, inside(key)));
      else check(schema.additionalProperties === false, `has an unknown field ${JSON.stringify(key)}`);
    }
  }
  return problems;
}
