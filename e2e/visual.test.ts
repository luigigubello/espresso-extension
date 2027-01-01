// How a login looks: copies of a page that the user saved, and honest pages.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ProtectedService, Verdict } from '../src/shared/types.ts';
import { base, context, files, hasBanner, until, verdictFor, worker } from './browser.ts';

async function open(page: Page, host: string, path: string, width: number, height: number): Promise<Verdict> {
  const url = `http://${host}:${new URL(base).port}/${path}`;
  await page.setViewportSize({ width, height });
  await page.goto('about:blank');
  await page.goto(url);
  await page.bringToFront();
  return verdictFor(url);
}

/** Saves the genuine page, which is open, from an extension page. */
async function saveBrand(popup: Page, serviceName = 'Contoso Tea'): Promise<void> {
  const saved = await popup.evaluate(async (serviceName) => {
    const [tab] = await chrome.tabs.query({ url: 'http://login.contoso.test/*' });
    return chrome.runtime.sendMessage({ type: 'save-reference', tabId: tab!.id, serviceId: null, serviceName, legitDomains: ['login.contoso.test'] });
  }, serviceName);
  assert.equal(saved.ok, true, JSON.stringify(saved));
}

test('a login saved on desktop is recognised on another site, on desktop and phone', async () => {
  const port = new URL(base).port;
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);
  const page = await context.newPage();
  await open(page, 'login.contoso.test', 'brand.html', 1280, 800);
  // A name, or a shared suffix, must not make this page official for others.
  for (const [serviceName, hosts, error] of [['Microsoft', ['login.contoso.test'], /not a known login address of Microsoft/], ['Contoso', ['login.contoso.test', 'co.uk'], /shared by many/]] as const) {
    const res = await popup.evaluate(async ([serviceName, legitDomains]) => {
      const [tab] = await chrome.tabs.query({ url: 'http://login.contoso.test/*' });
      return chrome.runtime.sendMessage({ type: 'save-reference', tabId: tab!.id, serviceId: null, serviceName, legitDomains });
    }, [serviceName, hosts] as const);
    assert.match(res.error, error);
  }
  await saveBrand(popup);

  const visual = (v: Verdict) => v.findings.find((f) => f.id === 'visual.match');
  // A different host for each size, because verdictFor() waits by URL.
  for (const [i, [width, height]] of ([[1280, 800], [1600, 900], [390, 844], [360, 640]] as const).entries()) {
    const clone = await open(page, `clone${i}.test`, 'brand.html', width, height);
    assert.ok(visual(clone), `clone not recognised at ${width}x${height}`);
    assert.equal(clone.level, 'dangerous');
    await until('banner', () => hasBanner(page));
    const other = await open(page, `library${i}.test`, 'other.html', width, height);
    assert.equal(visual(other), undefined, `unrelated login matched at ${width}x${height}`);
    assert.notEqual(other.level, 'dangerous');
  }

  // Analysing again with the banner on screen must give the same result.
  await open(page, 'clone-again.test', 'brand.html', 390, 844);
  await until('banner', () => hasBanner(page));
  const before = (await verdictFor(`http://clone-again.test:${port}/brand.html`)).analyzedAt;
  await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'http://clone-again.test/*' });
    await chrome.runtime.sendMessage({ type: 'reanalyze', tabId: tab!.id });
  });
  const again = await until('second analysis', async () => {
    const v = await verdictFor(`http://clone-again.test:${port}/brand.html`);
    return v.analyzedAt > before && v;
  });
  assert.ok(visual(again), 'the banner hid the page from the second screenshot');
  await page.close();
  await popup.close();
});

test('a dark copy, a page that only has the logo, and an honest page with the same form', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const brand = String(files.get('/brand.html'));
  files.set('/dark.html', brand.replace('<style>', '<style>html { filter: invert(1) hue-rotate(180deg); }'));
  files.set(
    '/logo.html',
    brand
      .replace('</style>', 'main { width: 700px; } h2 { font-size: 34px; margin: 90px 0; } button { width: 100%; background: #111; } @media (max-width: 600px) { main { width: 100%; } }</style>')
      .replace('Sign in</h2>', 'Your document is ready</h2>'),
  );
  files.set('/honest.html', brand.replace('#e2561b', '#1b7fe2; border-radius: 0; margin-left: 180px').replace('Contoso Tea', 'Zoo').replace('<h2>Sign in</h2>', '<h2 style="text-align: right">Members area</h2>'));

  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);
  const page = await context.newPage();
  const found = (v: Verdict) => v.findings.map((f) => f.id).filter((id) => id.startsWith('visual.'));
  for (const [name, width, height] of [['computer', 1280, 800], ['phone', 390, 844]] as const) {
    await open(page, 'login.contoso.test', 'brand.html', width, height);
    await saveBrand(popup);
    // The colours of the logo have changed too: only the neural network recognises it.
    assert.deepEqual(found(await open(page, `dark-${name}.test`, 'dark.html', width, height)), ['visual.recoloured', 'visual.altered-logo'], name);
    const logo = await open(page, `logo-${name}.test`, 'logo.html', width, height);
    assert.deepEqual(found(logo), ['visual.logo'], name);
    assert.equal(logo.level, 'suspicious');
    const honest = await open(page, `honest-${name}.test`, 'honest.html', width, height);
    assert.ok(!found(honest).some((id) => id !== 'visual.form'), `${name}: ${found(honest)}`);
    assert.equal(honest.level, 'unknown');
  }
  const services = await worker.evaluate(async () => (await chrome.storage.local.get('services')).services as ProtectedService[]);
  const references = services.find((s) => s.name === 'Contoso Tea')!.references;
  assert.ok(references.length >= 2 && references.every((r) => r.logo), 'the logo is saved with each reference');
  await page.close();
  await popup.close();
});

test('a logo that only its class names is saved, but not in place of one that is called logo', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const brand = String(files.get('/brand.html'));
  const withIcons = (menu: string, mark: string) =>
    brand.replace(
      '<b class="logo">Contoso Tea</b>',
      `<svg class="${menu}" width="40" height="30" style="display: block; margin-bottom: 40px"><path d="M0 3h40M0 15h40M0 27h40" stroke="#333" stroke-width="6"/></svg>
       <svg class="${mark}" width="48" height="48"><circle cx="24" cy="24" r="22" fill="#e2561b"/><path d="M14 14h20v20z" fill="#fff"/></svg>`,
    );
  files.set('/by-class.html', withIcons('icon icon-menu', 'icon icon-mark-contoso'));
  files.set('/by-logo.html', withIcons('icon contoso-menu', 'icon logo'));
  files.set('/unnamed.html', withIcons('icon icon-menu', 'icon icon-mark'));

  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);
  const page = await context.newPage();
  const logos: Array<string | undefined> = [];
  for (const path of ['by-class.html', 'by-logo.html', 'unnamed.html']) {
    await open(page, 'login.contoso.test', path, 1280, 800);
    await saveBrand(popup, path);
    const services = await worker.evaluate(async () => (await chrome.storage.local.get('services')).services as ProtectedService[]);
    logos.push(services.find((s) => s.name === path)!.references[0]!.logo);
  }
  const [byClass, byLogo, unnamed] = logos;
  assert.ok(byClass, 'the class names the site');
  assert.equal(byLogo, byClass, 'the same mark, not the menu');
  assert.equal(unnamed, undefined);
  await page.close();
  await popup.close();
});
