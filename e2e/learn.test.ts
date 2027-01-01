// The window opened to learn a login, when the user is signed in to that site.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addLogin, addedLogin, approve, context, files, FIXTURES, portOf, until, worker } from './browser.ts';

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
  // The first time the user is told how it works, and can say no.
  await options.click('#new-login');
  assert.match(await options.innerText('#login-window'), /How does it work\?.*sign out there.*Approve.*Got it/s);
  assert.equal(await options.isVisible('#login-form'), false);
  await options.click('#login-how-done');
  await options.click('#login-close');
  assert.equal(await options.isVisible('#login-window'), false);
  // Then only if they ask.
  await options.click('#new-login');
  assert.equal(await options.isVisible('#login-form'), true);
  assert.match(await options.innerText('#login-form'), /sign out if you are signed in, then press Approve/);
  await options.click('#login-help');
  assert.equal(await options.isVisible('#login-form'), false);
  await options.click('#login-how-done');
  assert.deepEqual(await opened(), []);
  await addLogin(options, 'Library', url);
  const window = await approve('my.library.test'); // too early: this is the account page
  assert.match(await window.innerText('body'), /Welcome back/);
  await until('the same question, with the problem', async () => window.evaluate(() => !!document.querySelector('espresso-approve')));
  assert.equal(await options.isEnabled('#login-add'), false, 'nothing was learned from the account page');

  await window.click('#out');
  await window.waitForURL(/bye/);
  await approve('my.library.test', 'Open the address again');
  await window.waitForURL(/account/);
  await window.waitForSelector('input');
  await approve('my.library.test');
  assert.match(await addedLogin(options), /✓ saved as Library \(my\.library\.test\), computer and phone layout/);
  assert.ok(window.isClosed());
  const windows = await opened();
  assert.deepEqual(windows.map((w) => w.type), ['popup'], 'one window for both layouts');
  await options.close();
});

test('only a click of the user approves, and closing the window is an answer too', async () => {
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await addLogin(options, 'Shop', `http://shop.test:${portOf()}/plain.html`);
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
  assert.equal(await options.isEnabled('#login-add'), false);
  await window.close();
  assert.match(await addedLogin(options), /✗ .*closed/);
  await options.close();
});

test('another address can be added to a service of the user, and taken away', async () => {
  const hosts = () => worker.evaluate(async () => {
    const { services } = await chrome.storage.local.get('services');
    return (services as Array<{ name: string; legitDomains: string[] }>).find((s) => s.name === 'Library')!.legitDomains;
  });
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const card = options.locator('#services .card', { hasText: 'Library' });
  await card.locator('summary').click();
  assert.equal(await card.getByRole('button', { name: 'Remove' }).count(), 1, 'only the service: its last address stays');
  const add = async (address: string, answer: 'accept' | 'dismiss' | null) => {
    let asked = '';
    if (answer) options.once('dialog', (d) => ((asked = d.message()), void d[answer]()));
    await card.locator('input').fill(address);
    await card.getByRole('button', { name: 'Add address' }).click();
    return () => asked;
  };
  await add('not an address', null);
  await until('error', () => card.getByText('This is not a web address').isVisible());
  // A shared suffix would make everybody's sites official.
  await add('https://pages.dev/login', 'accept');
  await until('error', () => card.getByText('pages.dev is shared by many sites').isVisible());
  const refused = await add('https://books.library.test/in', 'dismiss');
  assert.match(refused(), /Is books\.library\.test really an official address of Library\?/);
  assert.deepEqual(await hosts(), ['my.library.test']);
  await add('https://library-books.test/in?user=1', 'accept');
  await until('address', async () => (await hosts()).length === 2);
  assert.deepEqual(await hosts(), ['my.library.test', 'library-books.test']);
  options.once('dialog', (d) => void d.accept());
  await card.locator('li', { hasText: 'library-books.test' }).getByRole('button').click();
  await until('removed', async () => (await hosts()).length === 1);
  await options.close();
});

test('a service can be exported, removed and imported again', async () => {
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const card = options.locator('#services .card', { hasText: 'Library' });
  await card.locator('summary').click();
  const [download] = await Promise.all([options.waitForEvent('download'), card.getByRole('button', { name: 'Export' }).click()]);
  assert.equal(download.suggestedFilename(), 'library.json');
  const text = readFileSync(await download.path(), 'utf8');
  const saved = JSON.parse(text);
  assert.deepEqual([saved.format, saved.name, saved.legitDomains], ['espresso-service/1', 'Library', ['my.library.test']]);
  assert.ok(saved.references.length >= 2);

  const choose = (content: string) => options.setInputFiles('#import-service', { name: 'service.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  await choose('{"format": "espresso-backup/1"}');
  await until('refused', async () => /does not contain a service/.test((await options.textContent('#learn-status')) ?? ''));
  await choose(text);
  await until('question', () => options.isVisible('#import-window'));
  assert.match(await options.innerText('#import-window'), /Add Library\?.*my\.library\.test/s);
  await options.click('#import-add');
  await until('already there', async () => /Library is already/.test((await options.textContent('#import-status')) ?? ''));
  await options.click('#import-close');

  options.once('dialog', (d) => void d.accept());
  await card.getByRole('button', { name: 'Remove' }).click();
  await until('removed', async () => (await card.count()) === 0);
  // A shared suffix would make everybody's sites official.
  await choose(text.replaceAll('my.library.test', 'pages.dev'));
  await until('question', () => options.isVisible('#import-window'));
  await options.click('#import-add');
  await until('refused', async () => /pages\.dev is shared/.test((await options.textContent('#import-status')) ?? ''));
  await options.click('#import-close');
  await choose(text);
  await until('question', () => options.isVisible('#import-window'));
  await options.click('#import-add');
  await until('back', async () => (await card.count()) === 1);
  assert.equal(await options.isVisible('#import-window'), false);
  assert.equal(await card.locator('.chip.missing').count(), 0, 'it knows both layouts');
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
  // The other view draws the list again, with the same service open.
  await options.check('#advanced-view');
  await until('editor', () => card.locator('textarea').isVisible());
  assert.equal(await card.locator('textarea').inputValue(), 'accounts.google.com');
  await options.uncheck('#advanced-view');
  await options.close();
});

test('the popup opens the window with the address of the current tab', async () => {
  const options = await context.newPage();
  await options.goto(new URL(`/ui/options.html#${new URLSearchParams({ login: 'https://login.teabank.test/in?a=1' })}`, worker.url()).href);
  await until('window', () => options.isVisible('#login-window'));
  assert.equal(await options.inputValue('#login-url'), 'https://login.teabank.test/in?a=1');
  assert.equal(await options.inputValue('#login-name'), '');
  await options.close();
});

test('the user can change the addresses of a built-in service, remove it and bring it back', async () => {
  const google = () => worker.evaluate(async () => {
    const { services } = await chrome.storage.local.get('services');
    return (services as Array<{ id: string; legitDomains: string[] }>).find((s) => s.id === 'google')?.legitDomains;
  });
  const options = await context.newPage();
  const asked: string[] = [];
  options.on('dialog', (d) => (asked.push(d.message()), void d.accept()));
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const card = options.locator('#services .card', { hasText: 'Google' });
  await card.locator('summary').click();
  await card.locator('input').fill('https://sso.company.test/google');
  await card.getByRole('button', { name: 'Add address' }).click();
  await until('address', async () => (await google())?.length === 2);
  await card.locator('li', { hasText: 'accounts.google.com' }).getByRole('button').click();
  await until('removed', async () => (await google())?.join() === 'sso.company.test');
  assert.match(asked[1]!, /Espresso will warn you there as if it were a copy/);
  await card.getByRole('button', { name: 'Restore original addresses' }).click();
  await until('restored', async () => (await google())?.join() === 'accounts.google.com');
  await until('drawn again', async () => (await card.getByRole('button', { name: 'Restore original addresses' }).count()) === 0);

  // The advanced view refuses what would break the service or make too much official.
  await options.check('#advanced-view');
  await until('editor', () => card.locator('textarea').isVisible());
  for (const [text, error] of [['', /at least one address/], ['accounts.google.com\ntwo words', /two words: This is not/], ['co.uk', /shared by many sites/]] as const) {
    await card.locator('textarea').fill(text);
    await card.getByRole('button', { name: 'Save', exact: true }).click();
    await until('error', async () => error.test(await card.locator('.status').innerText()));
  }
  assert.deepEqual(await google(), ['accounts.google.com']);
  await options.uncheck('#advanced-view');

  await until('list', () => card.getByRole('button', { name: 'Add address' }).isVisible());
  await card.locator('.row').getByRole('button', { name: 'Remove' }).click();
  await until('gone', async () => (await card.count()) === 0);
  assert.equal(await google(), undefined);
  await options.reload(); // it does not come back by itself
  await until('listed as removed', async () => /Not protected.*Google/s.test(await options.innerText('#removed')));
  await addLogin(options, 'My Google', 'https://accounts.google.com/');
  await until('known', async () => /already knows this login: it is Google/.test((await options.textContent('#login-status')) ?? ''));
  await options.click('#login-close');
  assert.equal(await card.count(), 0);
  // From here, or from the search.
  await options.click('#removed button');
  await until('back', async () => (await card.count()) === 1);
  await options.click('#search-services');
  await until('all', async () => (await options.locator('#search-results li').count()) >= 7);
  // A long list of addresses is cut, unless the user looks for one of the others.
  const hidden = options.locator('#search-results code', { hasText: 'outlook.office365.com' });
  assert.equal(await hidden.isVisible(), false);
  await options.fill('#search', 'outlook.office365');
  await until('address', () => hidden.isVisible());
  await options.fill('#search', 'nothing like this');
  await until('none', () => options.getByText('Nothing found').isVisible());
  await options.fill('#search', 'accounts.google');
  const result = options.locator('#search-results li', { hasText: 'Google' });
  await result.getByRole('button', { name: 'Remove' }).click();
  await until('gone', async () => (await card.count()) === 0);
  await result.getByRole('button', { name: 'Add' }).click();
  await until('back', async () => (await card.count()) === 1);
  await options.click('#search-close');
  assert.deepEqual(await google(), ['accounts.google.com']);
  assert.equal(await options.isVisible('#removed'), false);
  await options.close();
});
