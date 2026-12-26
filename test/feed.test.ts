import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isListed, parseFeed } from '../src/shared/feed.ts';

const feed = parseFeed('evil.invalid\ndocs.popular.invalid/forms/x?id=1\ndocs.popular.invalid\n\n');

test('a listed host is bad on every page, a popular one only on the listed page', () => {
  assert.ok(isListed(feed, 'https://evil.invalid/any', false));
  assert.ok(!isListed(feed, 'https://www.evil.invalid/', false));
  assert.ok(isListed(feed, 'https://docs.popular.invalid/forms/x?id=1', true));
  assert.ok(!isListed(feed, 'https://docs.popular.invalid/', true));
  assert.ok(!isListed(feed, 'https://docs.popular.invalid/forms/y?id=1', true));
});

test('the parameters of a listed page matter, extra ones do not', () => {
  assert.ok(isListed(feed, 'https://docs.popular.invalid/forms/x/?utm=mail&id=1#top', true));
  assert.ok(!isListed(feed, 'https://docs.popular.invalid/forms/x?id=2', true));
  assert.ok(!isListed(feed, 'https://docs.popular.invalid/forms/x', true));
});

test('build-lists publishes whole hosts, except for popular domains', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lists-'));
  const raw = join(dir, 'raw');
  const out = join(dir, 'out');
  mkdirSync(raw);
  writeFileSync(join(raw, 'public_suffix_list.dat'), readFileSync(new URL('../data/public_suffix_list.dat', import.meta.url)));
  writeFileSync(join(raw, 'top-1m.csv'), '1,google.com\r\n2,pages.dev\r\n');
  writeFileSync(
    join(raw, 'feed.txt'),
    ['https://docs.google.com/forms/d/abc?x=1', 'https://kit.pages.dev/login?e=someone', 'http://evil.invalid/a', 'http://evil.invalid/b', 'not a url'].join('\n'),
  );
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build-lists.mjs', import.meta.url)), raw, out], { stdio: 'pipe' });
  const lines = readFileSync(join(out, 'feed.txt'), 'utf8').split('\n');
  assert.deepEqual(lines, ['docs.google.com/forms/d/abc?x=1', 'evil.invalid', 'kit.pages.dev']);
  assert.ok(!isListed(parseFeed(lines.join('\n')), 'https://docs.google.com/document/d/mine', true));
});
