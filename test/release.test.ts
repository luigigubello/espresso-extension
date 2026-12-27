import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/check-release.sh', import.meta.url));
const accepts = (version: string, ...tags: string[]) => spawnSync('sh', [script, version], { input: tags.map((t) => `${t}\n`).join('') }).status === 0;

test('a release needs a version greater than all the others', () => {
  assert.ok(accepts('0.1.0'));
  assert.ok(accepts('0.10.0', 'v0.9.0', 'v0.2.0'));
  assert.ok(accepts('1.0.0', 'v0.9.12', 'other', 'v2-draft'));
  assert.ok(!accepts('0.9.0', 'v0.9.0'));
  assert.ok(!accepts('0.9.0', 'v0.10.0', 'v0.8.0'));
  assert.ok(!accepts('0.9.9', 'v0.1.0', 'v1.0.0'));
});

test('a version has three numbers', () => {
  for (const version of ['', '1', '1.2', '1.2.3-beta', 'v1.2.3', '1.02.3', '1.2.3.4', '1.2.3\n9.9.9']) assert.ok(!accepts(version), version);
});

test('package.json and package-lock.json have the same version', () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  assert.equal(read('package-lock.json').version, read('package.json').version);
});
