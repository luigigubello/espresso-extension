#!/usr/bin/env node
// Builds the lists published on GitHub Pages and downloaded daily by the extension.
// Input: raw files downloaded by .github/workflows/lists.yml into raw/
//   raw/public_suffix_list.dat   https://publicsuffix.org/list/public_suffix_list.dat
//   raw/top-1m.csv               Tranco top list (rank,domain)
//   raw/feed.txt                 phishing feed, one URL per line
// Output: site/lists/{psl.dat,tranco.txt,feed.txt,manifest.json}
//
// Usage: node scripts/build-lists.mjs [rawDir] [outDir] [trancoSize]

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [rawDir = 'raw', outDir = 'site/lists', trancoSizeArg = '100000'] = process.argv.slice(2);
const trancoSize = Number(trancoSizeArg);
mkdirSync(outDir, { recursive: true });

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const read = (name) => {
  const p = join(rawDir, name);
  if (!existsSync(p)) throw new Error(`Missing ${p}`);
  return readFileSync(p, 'utf8');
};

const psl = read('public_suffix_list.dat');
if (!psl.includes('===BEGIN PRIVATE DOMAINS===')) throw new Error('PSL looks truncated');

const tranco = read('top-1m.csv')
  .split('\n')
  .map((l) => l.trim().split(',')[1]?.toLowerCase())
  .filter((d) => d && /^[a-z0-9.-]+$/.test(d))
  .slice(0, trancoSize)
  .join('\n');

const feedHosts = new Set();
for (const line of read('feed.txt').split('\n')) {
  try {
    const u = new URL(line.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') feedHosts.add(u.hostname.toLowerCase());
  } catch {
    // skip malformed lines
  }
}
const feed = [...feedHosts].sort().join('\n');

const files = { psl: ['psl.dat', psl], tranco: ['tranco.txt', tranco], feed: ['feed.txt', feed] };
const manifest = { generatedAt: new Date().toISOString(), files: {} };
for (const [name, [file, text]] of Object.entries(files)) {
  writeFileSync(join(outDir, file), text);
  manifest.files[name] = { path: file, sha256: sha256(text), entries: text ? text.split('\n').length : 0 };
}
writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest, null, 2));
