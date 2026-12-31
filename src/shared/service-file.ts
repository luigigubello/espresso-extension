// The file of a service: what the folder services/ is made of, and what the users
// export and import. Its format is a JSON Schema in services/schema/. Pure.

import v1 from '../../services/schema/v1.json' with { type: 'json' };
import { decode } from './fingerprint.ts';
import { hostnameOf, matchesAny } from './hostname.ts';
import { decodeLogo } from './logo.ts';
import { schemaProblems, type Schema } from './schema.ts';
import type { ProtectedService } from './types.ts';

export const SERVICE_FORMAT = 'espresso-service/1';

export interface ServiceReference {
  /** Hostname only: a full address may identify the user. */
  page: string;
  viewport: { width: number; height: number };
  /** Visual fingerprint, base64 (see fingerprint.ts). */
  print: string;
  /** Its logo, base64 (see logo.ts), where it was found. */
  logo?: string;
  passwordStep?: boolean;
}

export interface ServiceFile {
  format: typeof SERVICE_FORMAT;
  name: string;
  /** Where to see the login. */
  loginPage: string;
  legitDomains: string[];
  brandKeywords: string[];
  titleOnly?: boolean;
  assetHosts: string[];
  /** For whoever changes the file. */
  note?: string;
  references: ServiceReference[];
}

/** One for each version of the format. A released one never changes (see CLAUDE.md). */
const SCHEMAS: Readonly<Record<string, Schema>> = { [SERVICE_FORMAT]: v1 as Schema };

/** True for a file made by a version of Espresso newer than this one. */
export function isNewerFormat(data: unknown): boolean {
  const format = (data as { format?: unknown } | null | undefined)?.format;
  return typeof format === 'string' && /^espresso-service\/\d+$/.test(format) && !Object.hasOwn(SCHEMAS, format);
}

/** What is wrong in the file, in English: for developers. Empty if it can be used. */
export function serviceProblems(data: unknown): string[] {
  if (isNewerFormat(data)) return ['format is newer than this version of Espresso'];
  const problems = schemaProblems(data, SCHEMAS[SERVICE_FORMAT]!);
  if (problems.length) return problems;
  // What a schema cannot say.
  const file = data as ServiceFile;
  const check = (ok: boolean, problem: string) => void (ok || problems.push(problem));
  check(matchesAny(hostnameOf(file.loginPage) ?? '', file.legitDomains), 'loginPage must be on one of legitDomains');
  for (const k of file.brandKeywords) check(k === k.toLowerCase(), `brandKeywords: "${k}" must be in lowercase`);
  file.references.forEach(({ page, print, logo }, i) => {
    check(matchesAny(page, file.legitDomains), `references[${i}].page must be on one of legitDomains`);
    check(decode(print) !== null, `references[${i}].print is not a fingerprint`);
    check(logo === undefined || decodeLogo(logo) !== null, `references[${i}].logo is not a fingerprint`);
  });
  return problems;
}

/** For a service of the user, or for a built-in one with what this device learned. */
export function toServiceFile(service: ProtectedService, builtin?: Pick<ServiceFile, 'loginPage' | 'note' | 'references'>): ServiceFile {
  const own = service.references.map(({ sourceUrl, viewport, print, logo, passwordStep }) => ({
    page: hostnameOf(sourceUrl) ?? '',
    viewport: { width: Math.round(viewport.width), height: Math.round(viewport.height) },
    print,
    // Where the password is asked, the picture of the user may have been taken for the logo.
    ...(logo && !passwordStep && { logo }),
    ...(passwordStep && { passwordStep }),
  }));
  const legitDomains = [...new Set(service.legitDomains.map((d) => d.replace(/^\*\./, '')))];
  const seen = service.references.find((r) => !r.passwordStep) ?? service.references[0];
  return {
    format: SERVICE_FORMAT,
    name: service.name,
    loginPage: builtin?.loginPage ?? seen?.sourceUrl ?? `https://${legitDomains[0] ?? ''}/`,
    legitDomains,
    brandKeywords: service.brandKeywords,
    ...(service.titleOnly && { titleOnly: true }),
    assetHosts: service.assetHosts,
    ...(builtin?.note && { note: builtin.note }),
    // An address may have been taken away after its page was learned.
    references: [...(builtin?.references ?? []), ...own].filter((r) => matchesAny(r.page, legitDomains)),
  };
}

/** A checked file as a service of the user. */
export function fromServiceFile(file: ServiceFile, now: number): ProtectedService {
  const { name, loginPage, legitDomains, brandKeywords, titleOnly, assetHosts, references } = file;
  return {
    id: crypto.randomUUID(),
    name,
    legitDomains,
    brandKeywords,
    ...(titleOnly && { titleOnly }),
    assetHosts,
    references: references.map(({ page, ...look }) => ({
      id: crypto.randomUUID(),
      ...look,
      capturedAt: now,
      sourceUrl: hostnameOf(loginPage) === page ? loginPage : `https://${page}/`,
    })),
    builtin: false,
  };
}
