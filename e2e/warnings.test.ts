// The banner, the question before a password, and the sites that the user trusts.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { TrustedSite } from '../src/shared/types.ts';
import { bannerButton, base, context, files, hasBanner, portOf, until, verdictFor, worker } from './browser.ts';

const asked = (page: Page) => page.evaluate(() => !!document.querySelector('espresso-question'));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const trustedSites = () => worker.evaluate(async () => ((await chrome.storage.local.get('falsePositives')).falsePositives ?? []) as TrustedSite[]);

/** Opens the synthetic phishing page on a site of its own and waits for the warning. */
async function openKit(site: string, path = 'login.html'): Promise<Page> {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const page = await context.newPage();
  await page.goto(`http://${site}:${portOf()}/${path}`);
  await until('banner', () => hasBanner(page));
  return page;
}

async function press(page: Page, label: string): Promise<void> {
  const { x, y } = await bannerButton(page, label);
  await page.mouse.click(x, y);
}

/** What is on screen in the middle of a button: the host element of our shadow root, if nothing covers it. */
async function onTop(page: Page, label: string): Promise<string> {
  const at = await bannerButton(page, label);
  return page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.localName ?? '', at);
}

test('the page cannot hide the banner with styles or by moving it', async () => {
  const page = await openKit('hide.test');
  await page.addStyleTag({ content: 'espresso-warning { display: none !important; opacity: 0 !important; transform: translateY(-999px) !important }' });
  await page.evaluate(() => document.querySelector('espresso-warning')!.setAttribute('style', 'display:none !important;visibility:hidden !important'));
  assert.equal(await onTop(page, 'Leave this page'), 'espresso-warning');
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.hidden = true;
    document.body.append(box);
    box.append(document.querySelector('espresso-warning')!);
  });
  await until('banner back in its place', () => page.evaluate(() => document.querySelector('espresso-warning')?.parentNode === document.documentElement));
  assert.equal(await onTop(page, 'Leave this page'), 'espresso-warning');
  await page.close();
});

test('a password is not typed on a dangerous page until the user insists', async () => {
  const page = await openKit('guard.test');
  const value = () => page.inputValue('input[type=password]');
  // The rest of the page still works.
  await page.fill('input[type=email]', 'me@example.invalid');
  assert.equal(await asked(page), false);

  await page.focus('input[type=password]');
  await until('question', () => asked(page));
  await page.keyboard.type('secret');
  assert.equal(await value(), '');

  // Not even if the page hides the question, clicks for the user or takes the focus back.
  await page.addStyleTag({ content: 'espresso-question { display: none !important } dialog { position: fixed; inset: 0; width: 100vw; height: 100vh }' });
  assert.equal(await onTop(page, 'Type it anyway'), 'espresso-question');
  await page.evaluate(() => {
    const field = document.querySelector<HTMLInputElement>('input[type=password]')!;
    field.addEventListener('blur', () => field.focus());
    field.focus();
    document.querySelector('espresso-question')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await page.keyboard.type('secret');
  assert.equal(await value(), '');
  await page.evaluate(() => document.querySelector('espresso-question')!.remove());
  await until('question to come back', () => asked(page));

  await pause(1100); // the button is disabled at first
  await press(page, 'Type it anyway');
  await until('question to disappear', async () => !(await asked(page)));
  await page.focus('input[type=password]');
  await page.keyboard.type('secret');
  assert.equal(await value(), 'secret');
  assert.equal(await hasBanner(page), true, 'the warning stays');
  assert.deepEqual(await trustedSites(), [], 'typing a password does not mean trusting the site');
  await page.close();
});

test('Escape closes the question, and the next attempt asks again', async () => {
  const page = await openKit('escape.test');
  await page.focus('input[type=password]');
  await until('question', () => asked(page));
  await press(page, 'Type it anyway'); // still disabled, as in a double click
  assert.equal(await asked(page), true);
  await page.keyboard.press('Escape');
  await until('question to disappear', async () => !(await asked(page)));
  await page.focus('input[type=password]');
  await until('question', () => asked(page));
  await page.close();
});

test('pages that are not dangerous do not ask', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  files.set('/shop.html', '<!doctype html><title>Login</title><input type="password"><button>Sign in</button>');
  const url = `http://shop.test:${portOf()}/shop.html`;
  const page = await context.newPage();
  await page.goto(url);
  assert.notEqual((await verdictFor(url)).level, 'dangerous');
  await page.focus('input');
  await page.keyboard.type('secret');
  assert.equal(await page.inputValue('input'), 'secret');
  assert.equal(await asked(page), false);
  await page.close();
});

test('a password field in a frame of another site is guarded by the page', async () => {
  const port = portOf();
  files.set('/portal.html', `<!doctype html><title>Documents</title><iframe src="http://kit.test:${port}/login.html" style="width:700px;height:460px;margin-top:260px"></iframe>`);
  const page = await openKit('portal.test', 'portal.html');
  const frame = page.frames()[1]!;
  const inFrame = () => frame.inputValue('input[type=password]');
  await until('question', async () => {
    await frame.focus('input[type=password]');
    await pause(200);
    return asked(page);
  });
  assert.equal(await frame.evaluate(() => !!document.querySelector('espresso-question')), false, 'the question belongs to the page');
  await page.keyboard.type('secret');
  assert.equal(await inFrame(), '');
  await pause(1100);
  await press(page, 'Type it anyway');
  await until('typing in the frame', async () => {
    await frame.focus('input[type=password]');
    await page.keyboard.type('x');
    return (await inFrame()).length > 0;
  });
  assert.equal(await asked(page), false);
  await page.close();
});

test('"False alarm?" needs a confirmation on an extension page, and remembers the reasons', async () => {
  const page = await openKit('trusted.test');
  const { x, y } = await bannerButton(page, 'False alarm?');
  const [confirm] = await Promise.all([context.waitForEvent('page'), page.mouse.click(x, y)]);
  await confirm.waitForLoadState();
  assert.equal(await confirm.innerText('#host'), 'trusted.test');
  assert.deepEqual(await trustedSites(), [], 'the click on the banner alone must not trust the site');

  await confirm.click('#confirm');
  await until('banner to disappear', async () => !(await hasBanner(page)));
  const [site] = await trustedSites();
  assert.equal(site?.key, 'trusted.test');
  assert.ok(site.findings.some((f) => f.id === 'js.exfil-chat'), JSON.stringify(site));
  assert.ok(site.score && site.trustedAt);

  await page.bringToFront();
  await page.focus('input[type=password]');
  await page.keyboard.type('secret');
  assert.equal(await page.inputValue('input[type=password]'), 'secret', 'no question on a trusted site');

  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await until('list', async () => /trusted\.test[\s\S]*private chat/.test(await options.innerText('#false-positives')));
  await options.close();
  await page.close();
});

test('the popup can take the trust back', async () => {
  const url = `http://trusted.test:${portOf()}/login.html`;
  const page = await context.newPage();
  await page.goto(url);
  const verdict = await verdictFor(url);
  assert.equal(verdict.falsePositive, true);
  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);
  assert.equal(await popup.isVisible('#untrust'), false);
  // In a tab the popup looks at itself, so give this tab the verdict of the other page.
  await popup.evaluate(async (v) => {
    const tab = await chrome.tabs.getCurrent();
    await chrome.storage.session.set({ [`verdict:${tab!.id}`]: v });
  }, verdict);
  await popup.click('#untrust');
  await until('empty list', async () => (await trustedSites()).length === 0);
  await popup.close();
  await page.reload();
  await until('banner', () => hasBanner(page));
  await page.close();
});

test('the warning comes back when a trusted site is reported as phishing', async () => {
  // The first is as saved by older versions, the second was trusted although already reported.
  await worker.evaluate(() =>
    chrome.storage.local.set({
      falsePositives: ['hacked.test', { key: 'known.test', trustedAt: 1, score: 100, findings: [{ id: 'feed.listed', weight: 100, plain: 'x' }] }],
      settings: {},
    }),
  );
  files.set('/shop.html', '<!doctype html><title>Login</title><input type="password"><button>Sign in</button>');
  const visit = async (host: string, query = '') => {
    const url = `http://${host}:${portOf()}/shop.html${query}`;
    const page = await context.newPage();
    await page.goto(url);
    const verdict = await verdictFor(url);
    await page.close();
    return verdict;
  };
  assert.equal((await visit('hacked.test')).falsePositive, true);

  const feed = 'hacked.test\nknown.test';
  files.set('/lists/feed.txt', feed);
  files.set('/lists/manifest.json', JSON.stringify({ generatedAt: '2026-03-01T00:00:00Z', files: { feed: { path: 'feed.txt', sha256: createHash('sha256').update(feed).digest('hex'), entries: 2 } } }));
  await worker.evaluate((url) => chrome.storage.local.set({ settings: { listsBaseUrl: url } }), `${base}/lists/`);
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  assert.equal((await options.evaluate(() => chrome.runtime.sendMessage({ type: 'update-lists' }))).ok, true);
  await options.close();

  const hacked = await visit('hacked.test', '?later');
  assert.equal(hacked.level, 'dangerous');
  assert.match(hacked.findings[0]!.plain, /You trusted this site/);
  assert.equal((await visit('known.test')).level, 'safe');
});
