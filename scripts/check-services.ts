// Checks the files in services/. Usage: node scripts/check-services.ts [file...]
// Every file is checked. The files given, or all, are listed for the manual review.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { catalogueProblems, REVIEW_REMINDER, reviewNotes } from '../src/shared/catalogue.ts';
import { parsePsl } from '../src/shared/psl.ts';
import type { ServiceFile } from '../src/shared/service-file.ts';

const root = new URL('../', import.meta.url);
const psl = parsePsl(readFileSync(new URL('data/public_suffix_list.dat', root), 'utf8'));
const files: Record<string, unknown> = {};
/** Folder of each service. */
const place: Record<string, string> = {};
let failed = false;

function fail(name: string, problems: readonly string[]): void {
  failed = true;
  console.error(`✗ services/${name}\n${problems.map((p) => `    ${p}`).join('\n')}`);
}

for (const name of readdirSync(new URL('services/', root))) {
  if (!['README.md', 'schema', 'official', 'community'].includes(name)) fail(name, ['a service goes in the folder community/']);
}
for (const group of ['official', 'community']) {
  const folder = new URL(`services/${group}/`, root);
  for (const name of readdirSync(folder)) {
    if (name === '.gitkeep') continue;
    const id = name.replace(/\.json$/, '');
    if (id === name) fail(`${group}/${name}`, ['only .json files belong here, one for each service']);
    else if (place[id]) fail(`${group}/${name}`, [`${place[id]}/ has a file with the same name`]);
    else {
      try {
        files[id] = JSON.parse(readFileSync(new URL(name, folder), 'utf8'));
        place[id] = group;
      } catch {
        fail(`${group}/${name}`, ['it is not JSON']);
      }
    }
  }
}

const all = catalogueProblems(files, psl);
for (const [id, problems] of all) if (problems.length) fail(`${place[id]}/${id}.json`, problems);
if (!failed) console.log(`✓ ${all.size} services`);

const asked = process.argv.slice(2).filter((f) => f.endsWith('.json') && existsSync(f)).map((f) => basename(f, '.json'));
const review = [...all.keys()].filter((id) => !all.get(id)!.length && (!process.argv[2] || asked.includes(id)));
if (review.length) console.log(`\n⚠️ ${REVIEW_REMINDER}\n`);
const valid = Object.fromEntries(Object.entries(files).filter(([id]) => !all.get(id)!.length)) as Record<string, ServiceFile>;
for (const id of review) console.log(reviewNotes(id, valid, psl, place[id] === 'official'));

if (failed) process.exit(1);
