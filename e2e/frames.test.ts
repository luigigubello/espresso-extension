// Logins inside frames.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { approve, bannerButton, base, context, files, FIXTURES, hasBanner, until, verdictFor, worker } from './browser.ts';

/** A page of its own site that shows another one in a frame. */
const framePage = (src: string, extra = '') =>
  `<!doctype html><title>Documents</title><h1>Shared documents</h1><iframe ${src} style="border:3px solid #ccc;width:700px;height:460px"></iframe>${extra}`;

test('a login inside a frame is analysed together with the page', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true }, 'list:tranco': 'popular.test' }));
  const port = new URL(base).port;
  files.set('/portal.html', framePage(`src="http://kit.test:${port}/login.html"`));
  const url = `http://portal.test:${port}/portal.html`;
  const page = await context.newPage();
  await page.goto(url);
  const verdict = await until('verdict with the frame', async () => {
    const v = await verdictFor(url);
    return v.frameHost ? v : null;
  });
  assert.equal(verdict.hostname, 'portal.test', 'the page keeps its own identity');
  assert.equal(verdict.frameHost, 'kit.test');
  assert.equal(verdict.level, 'dangerous');
  const ids = verdict.findings.map((f) => f.id);
  for (const id of ['page.login-frame', 'brand.assets.microsoft', 'js.exfil-chat']) assert.ok(ids.includes(id), `missing ${id} in ${ids.join(', ')}`);
  await until('banner', () => hasBanner(page));
  const inFrame = await page.frames()[1]!.evaluate(() => !!document.querySelector('espresso-warning'));
  assert.equal(inFrame, false, 'the banner belongs to the page');

  // Trusting it covers this pair only.
  const { x, y } = await bannerButton(page, 'False alarm?');
  const [confirm] = await Promise.all([context.waitForEvent('page'), page.mouse.click(x, y)]);
  await confirm.waitForLoadState();
  assert.equal(await confirm.innerText('#frame-host'), 'kit.test');
  await confirm.click('#confirm');
  await until('banner to disappear', async () => !(await hasBanner(page)));
  const trusted = await worker.evaluate(async () => (await chrome.storage.local.get('falsePositives')).falsePositives as Array<{ key: string }>);
  assert.deepEqual(trusted.map((s) => s.key), ['portal.test > kit.test']);
  await worker.evaluate(() => chrome.storage.local.remove('falsePositives'));
  await page.close();
});

test('frames without an address are analysed, hidden ones are ignored', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const port = new URL(base).port;
  const login = readFileSync(new URL('login.html', FIXTURES), 'utf8').replaceAll('"', '&quot;');
  files.set('/srcdoc.html', framePage(`srcdoc="${login}"`));
  files.set('/sandbox.html', framePage(`sandbox="allow-scripts" srcdoc="${login}"`));
  files.set('/hidden.html', framePage(`src="http://kit.test:${port}/login.html"`).replace('width:700px;height:460px', 'width:700px;height:460px;visibility:hidden'));
  for (const name of ['srcdoc', 'sandbox']) {
    const url = `http://${name}.test:${port}/${name}.html`;
    const page = await context.newPage();
    await page.goto(url);
    const v = await until(`${name} login`, async () => {
      const found = await verdictFor(url);
      return found.level === 'dangerous' && found;
    });
    assert.equal(v.frameHost, null, 'it has no other host than the page');
    await page.close();
  }
  const url = `http://hidden.test:${port}/hidden.html`;
  const page = await context.newPage();
  await page.goto(url);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal((await verdictFor(url)).level, 'safe');
  await page.close();
});

test('an official login in a frame can be learned, is fine elsewhere, and its copies are recognised', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const port = new URL(base).port;
  // Green instead of orange, not to look like the logins saved by the other tests.
  files.set('/id.html', readFileSync(new URL('brand.html', FIXTURES), 'utf8').replace('#e2561b', '#0a7d3c').replace('#5b2a86', '#0a7d3c').replace('Contoso Tea', 'Fruit').replaceAll('Contoso', 'Fruit'));
  files.set('/account.html', framePage(`src="http://id.fruit.test:${port}/id.html"`));
  files.set('/copy.html', framePage(`src="http://fruit-copy.test:${port}/id.html"`));

  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await options.fill('#new-urls', `http://account.fruit.test:${port}/account.html`);
  options.on('dialog', (d) => void d.accept());
  await options.click('#learn');
  await approve('account.fruit.test');
  await until('result', async () => /[✓✗]/.test(await options.innerText('#learn-log')));
  await until('end', () => options.isEnabled('#learn'));
  const service = await worker.evaluate(async () => {
    const { services } = await chrome.storage.local.get('services');
    return (services as Array<{ name: string; legitDomains: string[]; references: unknown[] }>).find((s) => s.name === 'Fruit');
  });
  assert.ok(service?.references.length, await options.innerText('#learn-log'));
  assert.deepEqual(service.legitDomains, ['account.fruit.test', 'id.fruit.test']);
  await options.close();

  const visit = async (host: string, path: string) => {
    const page = await context.newPage();
    const url = `http://${host}:${port}/${path}`;
    await page.goto(url);
    await new Promise((r) => setTimeout(r, 2500)); // the frame reports itself after the page
    const v = await verdictFor(url);
    await page.close();
    return v;
  };
  const official = await visit('partner.test', 'account.html');
  assert.ok(official.findings.some((f) => f.id === 'page.official-frame'), JSON.stringify(official.findings));
  assert.equal(official.level, 'safe');
  const copy = await visit('news.test', 'copy.html');
  assert.ok(copy.findings.some((f) => f.id === 'visual.match' && f.message.includes('Fruit')), JSON.stringify(copy.findings));
  assert.equal(copy.level, 'dangerous');
});
