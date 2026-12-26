import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LANGUAGES } from '../src/shared/i18n.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const list = (dir: string) => readdirSync(new URL(dir, root), { recursive: true, encoding: 'utf8' }).map((f) => `${dir}${f}`);
const load = (lang: string) => JSON.parse(read(`static/_locales/${lang}/messages.json`)) as Record<string, { message: string }>;

const en = load('en');
const pages = list('static/ui/').filter((f) => f.endsWith('.html'));
const languages = readdirSync(new URL('static/_locales/', root)).filter((l) => l !== 'en');

for (const lang of languages) {
  test(`${lang}: every text is translated, with the same values`, () => {
    const other = load(lang);
    assert.deepEqual(Object.keys(other), Object.keys(en));
    const values = (text: string) => [...new Set(text.match(/\$\d/g))].sort();
    for (const [key, { message }] of Object.entries(en)) {
      assert.ok(other[key]!.message.trim(), key);
      assert.deepEqual(values(other[key]!.message), values(message), key);
    }
    // Limit of the Chrome Web Store.
    assert.ok(other.extDescription!.message.length <= 132);
  });
}

test('the user can choose every language', () => {
  assert.deepEqual([...LANGUAGES].sort(), readdirSync(new URL('static/_locales/', root)).sort());
});

test('the browser accepts every text', () => {
  assert.ok(en.extDescription!.message.length <= 132);
  for (const [key, { message }] of Object.entries(en)) {
    assert.match(key, /^\w+$/);
    assert.doesNotMatch(message, /\$(?!\d)/, `${key}: a literal $ must be written as $$`);
  }
});

test('every text is used, and every text that is used exists', () => {
  const code = [...list('src/').filter((f) => f.endsWith('.ts')), 'scripts/build.mjs'].map(read).join('\n');
  const html = pages.map(read).join('\n');
  for (const [, key] of html.matchAll(/data-i18n(?:-placeholder)?="(\w+)"/g)) assert.ok(en[key!], `${key} does not exist`);
  const unused = Object.keys(en).filter((k) => !code.includes(`'${k}'`) && !code.includes(`__MSG_${k}__`) && !html.includes(`="${k}"`));
  assert.deepEqual(unused, []);
});

test('the pages contain no text of their own', () => {
  for (const page of pages) {
    const text = read(page).replace(/<script.*?<\/script>|<!--.*?-->|<[^>]*>/gs, ' ').replaceAll('Espresso', '').trim();
    assert.equal(text, '', page);
  }
});
