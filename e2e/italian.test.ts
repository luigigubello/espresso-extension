// The interface in a browser set to Italian.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bannerButton, context, hasBanner, launch, portOf, until, verdictFor, worker } from './browser.ts';

launch.language = 'it';

test('an Italian browser gets warnings, popup and settings in Italian', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  assert.match(await worker.evaluate(() => chrome.runtime.getManifest().description ?? ''), /probabilmente phishing/);

  const url = `http://truffa.test:${portOf()}/login.html`;
  const page = await context.newPage();
  await page.goto(url);
  await until('banner', () => hasBanner(page));
  for (const label of ['Lascia la pagina', 'Chiudi avviso', 'Falso allarme?']) await bannerButton(page, label);
  const verdict = await verdictFor(url);
  assert.ok(verdict.findings.some((f) => f.plain.startsWith('La pagina può inviare quello che scrivi')), JSON.stringify(verdict.findings));
  await page.focus('input[type=password]');
  await until('question', () => page.evaluate(() => !!document.querySelector('espresso-question')));
  await bannerButton(page, 'Scrivila comunque');
  await page.close();

  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);
  await popup.evaluate(async (v) => {
    const tab = await chrome.tabs.getCurrent();
    await chrome.storage.session.set({ [`verdict:${tab!.id}`]: v });
  }, verdict);
  await until('advice', async () => (await popup.innerText('#verdict')).includes('Non scrivere la password'));
  assert.equal(await popup.innerText('#reanalyze'), 'Analizza di nuovo');
  assert.equal(await popup.getAttribute('html', 'lang'), 'it');
  await popup.close();

  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await options.check('#advanced-view');
  assert.equal(await options.title(), 'Impostazioni di Espresso');
  const text = await options.innerText('body');
  assert.match(text, /Siti di cui ti fidi/);
  assert.match(text, /oltre a quelli già inclusi/);
  assert.doesNotMatch(text, /\b(the|your|save|with|login pages)\b/i, 'something is still in English');
  await options.close();
});
