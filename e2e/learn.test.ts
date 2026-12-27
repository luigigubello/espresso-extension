// The window opened to learn a login, when the user is signed in to that site.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { approve, context, files, FIXTURES, portOf, until, worker } from './browser.ts';

/** With a session, set by ?in, it shows the account instead of the login. */
const account = readFileSync(new URL('brand.html', FIXTURES), 'utf8').replace(
  '</main>',
  `</main><script>
    if (location.search === '?in') document.cookie = 'session=1';
    if (document.cookie.includes('session=1')) {
      document.querySelector('main').innerHTML = '<h1>Welcome back</h1><button id="out">Sign out</button>';
      document.querySelector('#out').onclick = () => {
        document.cookie = 'session=; max-age=0';
        location.href = '/bye.html';
      };
    }
  </script>`,
);

interface Opened { focused: boolean; type: string }
const opened = () => worker.evaluate(() => (globalThis as unknown as { opened: Opened[] }).opened);

test('a user who is signed in signs out and approves the login page', async () => {
  files.set('/account.html', account);
  files.set('/bye.html', '<!doctype html><title>Bye</title><p>You are signed out.');
  await worker.evaluate(async () => {
    await chrome.storage.local.set({ settings: { localOnly: true } });
    const g = globalThis as unknown as { opened: Opened[] };
    g.opened = [];
    chrome.windows.onCreated.addListener(({ focused, type }) => g.opened.push({ focused, type: type! }));
  });
  const url = `http://my.library.test:${portOf()}/account.html`;
  const page = await context.newPage();
  await page.goto(`${url}?in`);
  await page.close();

  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await options.fill('#new-urls', url);
  // The user is told first, and can say no.
  options.once('dialog', (d) => void d.dismiss());
  const [notice] = await Promise.all([options.waitForEvent('dialog'), options.click('#learn')]);
  assert.match(notice.message(), /Sign out there.*Approve/);
  assert.equal(await options.isEnabled('#learn'), true);
  assert.deepEqual(await opened(), []);
  options.on('dialog', (d) => void d.accept());
  await options.click('#learn');
  const window = await approve('my.library.test'); // too early: this is the account page
  assert.match(await window.innerText('body'), /Welcome back/);
  await until('the same question, with the problem', async () => window.evaluate(() => !!document.querySelector('espresso-approve')));
  assert.equal(await options.isEnabled('#learn'), false, 'nothing was learned from the account page');

  await window.click('#out');
  await window.waitForURL(/bye/);
  await approve('my.library.test', 'Open the address again');
  await window.waitForURL(/account/);
  await window.waitForSelector('input');
  await approve('my.library.test');
  await until('end', () => options.isEnabled('#learn'));
  assert.match(await options.innerText('#learn-log'), /✓ saved as Library \(my\.library\.test\), computer and phone layout/);
  assert.ok(window.isClosed());
  const windows = await opened();
  assert.deepEqual(windows.map((w) => w.type), ['popup'], 'one window for both layouts');
  await options.close();
});

test('only a click of the user approves, and closing the window is an answer too', async () => {
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await options.fill('#new-urls', `http://shop.test:${portOf()}/plain.html`);
  options.on('dialog', (d) => void d.accept());
  await options.click('#learn');
  const window = await until('window', async () => context.pages().find((p) => p.url().includes('shop.test')));
  await until('question', () => window.evaluate(() => !!document.querySelector('espresso-approve')));
  // The page can neither see the buttons nor remove the box.
  await window.evaluate(() => {
    const host = document.querySelector('espresso-approve')!;
    if (host.shadowRoot) throw new Error('open shadow root');
    host.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    host.remove();
  });
  await until('box back', () => window.evaluate(() => !!document.querySelector('espresso-approve')));
  assert.equal(await options.isEnabled('#learn'), false);
  await window.close();
  await until('end', () => options.isEnabled('#learn'));
  assert.match(await options.innerText('#learn-log'), /✗ .*closed/);
  await options.close();
});

test('the services are a list, and each one opens with its options', async () => {
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await until('list', async () => (await options.locator('#services summary').count()) >= 7);
  const names = await options.locator('#services summary strong').allInnerTexts();
  for (const name of ['Microsoft', 'Google', 'Netflix', 'Spotify', 'Facebook', 'Instagram', 'TikTok']) assert.ok(names.includes(name), name);
  const card = options.locator('#services .card', { hasText: 'Google' });
  assert.equal(await card.getByText('accounts.google.com').isVisible(), false);
  await card.locator('summary').click();
  assert.equal(await card.getByText('accounts.google.com').isVisible(), true);
  assert.equal(await card.getByRole('button', { name: 'Remove' }).count(), 0, 'built-in services stay');
  // The other view draws the list again, with the same service open.
  await options.check('#advanced-view');
  await until('editor', () => card.locator('textarea').isVisible());
  assert.equal(await card.locator('textarea').inputValue(), 'accounts.google.com');
  await options.uncheck('#advanced-view');
  await options.close();
});
