import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { REFERENCES, SERVICES } from '../src/shared/builtin-services.ts';
import { alike, catalogueProblems, reviewNotes } from '../src/shared/catalogue.ts';
import { parsePsl } from '../src/shared/psl.ts';
import { unsupported } from '../src/shared/schema.ts';
import { fromServiceFile, serviceProblems, toServiceFile, type ServiceFile } from '../src/shared/service-file.ts';
import { builtinReferences, DEFAULT_SERVICES } from '../src/shared/services.ts';

const psl = parsePsl(readFileSync(new URL('../data/public_suffix_list.dat', import.meta.url), 'utf8'));
const files: Record<string, ServiceFile> = Object.fromEntries(Object.entries(SERVICES).map(([id, { community, ...s }]) => [id, { ...s, references: REFERENCES[id]! }]));

/** A correct file, with some changes. */
const tea = (changes: object = {}): ServiceFile => ({
  ...structuredClone(files.netflix!),
  name: 'Tea Bank',
  loginPage: 'https://login.teabank.com/in',
  legitDomains: ['login.teabank.com'],
  brandKeywords: ['tea bank'],
  references: files.netflix!.references.map((r) => ({ ...r, page: 'login.teabank.com' })),
  ...changes,
});

test('the files of the repository are correct', () => {
  for (const [id, problems] of catalogueProblems(files, psl)) assert.deepEqual(problems, [], id);
});

test('a service can be exported and imported', () => {
  assert.deepEqual(serviceProblems(tea()), []);
  const service = fromServiceFile(tea(), 5);
  assert.equal(service.builtin, false);
  assert.equal(service.references[0]!.sourceUrl, 'https://login.teabank.com/in');
  const { note, ...same } = tea();
  assert.deepEqual(toServiceFile(service), same);
});

test('the file of a service has no more addresses than its login page', () => {
  const service = fromServiceFile(tea(), 5);
  service.references[1]!.sourceUrl = 'https://login.teabank.com/customers/1234/password';
  service.references.push({ ...service.references[0]!, sourceUrl: 'https://old.teabank.com/' });
  const text = JSON.stringify(toServiceFile(service));
  assert.doesNotMatch(text, /1234|capturedAt|old\.teabank/);
});

test('a built-in service is exported with what the user added, for a correction', () => {
  const service = structuredClone(DEFAULT_SERVICES.find((s) => s.id === 'facebook')!);
  service.references = fromServiceFile(files.netflix!, 5).references.slice(0, 1).map((r) => ({ ...r, sourceUrl: 'https://m.facebook.com/login', passwordStep: true }));
  const file = toServiceFile(service, { ...SERVICES.facebook!, references: builtinReferences(service) });
  assert.deepEqual(serviceProblems(file), []);
  assert.equal(file.references.length, files.facebook!.references.length + 1);
  assert.equal(file.references.at(-1)!.passwordStep, true);
  assert.ok(service.references[0]!.logo);
  assert.equal(file.references.at(-1)!.logo, undefined, 'it may be the picture of the user');
  assert.equal(file.note, files.facebook!.note);
});

test('a file that is damaged or made by hand to deceive is refused', () => {
  for (const data of [undefined, null, [], 'x', {}, { format: 'espresso-backup/1', services: [] }]) assert.notDeepEqual(serviceProblems(data), []);
  const print = files.netflix!.references[0]!.print;
  const reference = { page: 'login.teabank.com', viewport: { width: 1280, height: 800 }, print };
  for (const [changes, problem] of [
    [{ name: ' ' }, /name is not valid/],
    [{ brandKeywords: ['   '] }, /not valid/], // it would be on every page
    [{ loginPage: 'https://login.teabank.com/\n- [x] checked' }, /not valid/], // it is printed for the reviewer
    [{ legitDomains: ['login.teabank.com', 'kit.example:8080'] }, /not valid/],
    [{ extra: 1 }, /unknown field "extra"/],
    [{ constructor: 1 }, /unknown field "constructor"/],
    [{ format: 'espresso-service/2' }, /newer/],
    [{ format: 'other/1' }, /format must be/],
    [{ legitDomains: [] }, /legitDomains needs at least 1/],
    [{ legitDomains: ['login.teabank.com', 'com'] }, /is not valid: "com"/],
    [{ legitDomains: ['login.teabank.com', '*.kit.example'] }, /not valid/],
    [{ legitDomains: ['login.teabank.com', '192.0.2.1'] }, /not valid/],
    [{ legitDomains: ['login.teabank.com', 7] }, /of type string/],
    [{ brandKeywords: ['a'] }, /shorter than 3/],
    [{ brandKeywords: ['Tea Bank'] }, /lowercase/],
    [{ brandKeywords: ['tea bank', 'tea bank'] }, /repeats/],
    [{ loginPage: 'https://kit.example/' }, /loginPage/],
    [{ loginPage: 'javascript:alert(1)' }, /loginPage/],
    [{ references: 'x' }, /references/],
    [{ references: [null] }, /of type object/],
    [{ references: [{ ...reference, page: 'kit.example' }] }, /page/],
    [{ references: [{ ...reference, print: 'AAAA' }] }, /print/],
    [{ references: [{ ...reference, logo: '<svg>' }] }, /logo/],
    [{ references: [{ ...reference, viewport: { width: '1', height: 1 } }] }, /viewport/],
    [{ references: [{ ...reference, sourceUrl: 'https://login.teabank.com/?user=1' }] }, /unknown field/],
  ] as Array<[object, RegExp]>) {
    assert.match(serviceProblems(tea(changes)).join('\n'), problem, JSON.stringify(changes).slice(0, 100));
  }
});

test('a proposed service must be complete, and must not get in the way of the others', () => {
  const problems = (id: string, file: unknown) => catalogueProblems({ ...files, [id]: file }, psl).get(id)!.join('\n');
  assert.equal(problems('tea-bank', tea()), '');
  assert.match(problems('Tea Bank', tea()), /name of the file/);
  const only = (host: string) => tea({ legitDomains: [host], loginPage: `https://${host}/`, references: tea().references.map((r) => ({ ...r, page: host })) });
  assert.match(problems('tea', only('co.uk')), /shared by many sites/);
  assert.match(problems('tea', only('teabank.pages.dev')), /anyone can publish \(pages\.dev\)/);
  assert.match(problems('tea', tea({ loginPage: 'http://login.teabank.com/' })), /https/);
  assert.match(problems('tea', tea({ name: ' NETFLIX' })), /same name.*country/);
  // These may be honest: the reviewer decides.
  assert.equal(problems('tea', only('login.live.com')), '');
  assert.equal(problems('tea', tea({ brandKeywords: ['netflix', 'tea'] })), '');
  assert.match(problems('tea', tea({ brandKeywords: ['login'] })), /everybody/);
  assert.match(problems('tea', tea({ references: tea().references.filter((r) => r.viewport.width >= 1000) })), /phone layout/);
  assert.match(problems('tea', tea({ references: tea().references.filter((r) => r.viewport.width < 600) })), /computer layout/);
  assert.match(problems('tea', tea({ references: tea().references.map(({ logo, ...r }) => r) })), /logo/);
});

test('the review lists every address, and says what is unusual', () => {
  assert.deepEqual(alike('facebook', files), ['instagram'], 'the same company');
  assert.deepEqual(alike('microsoft', files), []);
  const all = { ...files, tea: tea({ legitDomains: ['login.teabank.com', 'teabank.org'] }) };
  const notes = reviewNotes('tea', all, psl, false);
  assert.doesNotMatch(notes, /in official/);
  assert.match(reviewNotes('tea', all, psl, true), /in official\/, on for everybody/);
  assert.match(notes, /\[ \] login\.teabank\.com$/m);
  assert.match(notes, /\[ \] teabank\.org and every subdomain/);
  assert.match(notes, /looks like the login of netflix/);
  const common = reviewNotes('tea', { ...files, tea: tea({ legitDomains: ['live.com'], brandKeywords: ['outlook'] }) }, psl, false);
  assert.match(common, /live\.com is also an address of microsoft/);
  assert.match(common, /"outlook" is also a keyword of microsoft/);
});

test('the schema uses only what our validator understands', () => {
  const folder = new URL('../services/schema/', import.meta.url);
  for (const name of readdirSync(folder)) {
    const schema = JSON.parse(readFileSync(new URL(name, folder), 'utf8'));
    assert.deepEqual(unsupported(schema), [], name);
    assert.equal(schema.properties.format.const, `espresso-service/${/^v(\d+)\.json$/.exec(name)![1]}`);
  }
  assert.deepEqual(unsupported({ items: { properties: { a: { oneOf: [] } as object } } }), ['oneOf']);
});
