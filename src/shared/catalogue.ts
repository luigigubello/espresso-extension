// Checks on the files in services/ that a single file cannot pass or fail by itself.
// They cannot tell whether an address is official: only a person can. Pure.

import { DEFAULT_SETTINGS } from './defaults.ts';
import { decode } from './fingerprint.ts';
import { matchesDomain } from './hostname.ts';
import { decodeLogo } from './logo.ts';
import { lookup, type PslRules } from './psl.ts';
import { fromServiceFile, serviceProblems, type ServiceFile } from './service-file.ts';
import { sameName } from './services.ts';
import { bestVisualMatch, weightOf } from './visual.ts';

/** On the login pages of everybody. */
const COMMON_WORDS = new Set(['account', 'accounts', 'bank', 'banca', 'cloud', 'email', 'home', 'login', 'mail', 'online', 'password', 'sign in', 'support', 'webmail', 'welcome']);

/** Problems of each file, by id. */
export function catalogueProblems(files: Readonly<Record<string, unknown>>, psl: PslRules): Map<string, string[]> {
  const all = new Map(Object.keys(files).map((id) => [id, serviceProblems(files[id])]));
  // The rest needs files that can be read.
  const valid = Object.entries(files).filter(([id]) => !all.get(id)!.length) as Array<[string, ServiceFile]>;

  for (const [id, file] of valid) {
    const problems = all.get(id)!;
    const others = valid.filter(([other]) => other !== id);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) problems.push('the name of the file must have only a-z, 0-9 and "-"');
    if (!file.loginPage.startsWith('https://')) problems.push('loginPage must start with https://');

    for (const host of file.legitDomains) {
      const { registrableDomain, privateSuffix } = lookup(psl, host);
      if (!registrableDomain) problems.push(`${host} is shared by many sites`);
      else if (privateSuffix) problems.push(`${host} is on a platform where anyone can publish (${privateSuffix})`);
    }
    for (const [other, { name }] of others) {
      if (sameName(name, file.name)) problems.push(`${other} has the same name: add something that tells them apart, such as the country`);
    }
    if (!file.brandKeywords.length) problems.push('brandKeywords is empty');
    for (const k of file.brandKeywords) if (COMMON_WORDS.has(k)) problems.push(`the keyword "${k}" is on the login pages of everybody`);

    const { references } = file;
    if (!references.some((r) => r.viewport.width >= 1000)) problems.push('the computer layout is missing (at least 1000 pixels wide)');
    if (!references.some((r) => r.viewport.width < 600)) problems.push('the phone layout is missing (less than 600 pixels wide)');
    if (!references.some((r) => r.logo)) problems.push('no reference has the logo');
  }
  return all;
}

/** Other services with the same look: normal for the same company, otherwise the page may be a copy. */
export function alike(id: string, files: Readonly<Record<string, ServiceFile>>): string[] {
  const others = Object.entries(files).filter(([other]) => other !== id).map(([other, file]) => ({ ...fromServiceFile(file, 0), id: other }));
  const found = files[id]!.references.flatMap((r) => {
    const look = { print: decode(r.print)!, marks: r.logo ? [decodeLogo(r.logo)!] : [] };
    const match = bestVisualMatch([look], others, DEFAULT_SETTINGS.visualThreshold);
    return match && weightOf(match) > 0 ? match.serviceId : [];
  });
  return [...new Set(found)];
}

/** Addresses and keywords in common with other services: normal for the same company or a common word. */
function shared(id: string, files: Readonly<Record<string, ServiceFile>>): string[] {
  const { legitDomains, brandKeywords } = files[id]!;
  return Object.entries(files).filter(([other]) => other !== id).flatMap(([other, file]) => [
    ...legitDomains.filter((h) => file.legitDomains.some((d) => matchesDomain(h, d) || matchesDomain(d, h))).map((h) => `${h} is also an address of ${other}: is it the same company?`),
    ...brandKeywords.filter((k) => file.brandKeywords.includes(k)).map((k) => `"${k}" is also a keyword of ${other}`),
  ]);
}

/** What a person has to check, which no program can. */
export function reviewNotes(id: string, files: Readonly<Record<string, ServiceFile>>, psl: PslRules, official: boolean): string {
  const file = files[id]!;
  const hosts = file.legitDomains.map((h) => `  - [ ] ${h}${lookup(psl, h).registrableDomain === h ? ' and every subdomain: can people publish on one of them?' : ''}`);
  const same = alike(id, files).map((other) => `  - [ ] It looks like the login of ${other}: is it the same company?`);
  const place = official ? ['  - [ ] It is in official/, on for everybody. Contributions go in community/'] : [];
  return [`- ${id} (login page: ${file.loginPage})`, ...place, ...hosts, ...shared(id, files).map((note) => `  - [ ] ${note}`), ...same].join('\n');
}

export const REVIEW_REMINDER =
  'These checks cannot tell whether an address is official. A wrong one becomes official for everybody who has the service, ' +
  'and Espresso would show no warnings there. Before merging, a person must check each address of the services below ' +
  'on a source that does not come from the pull request.';
