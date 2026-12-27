// The flows that unit tests cannot reach: analysis, modes, learning, calibration, popup.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Sample, Verdict } from '../src/shared/types.ts';
import { makeZip } from '../test/make-zip.ts';
import { approve, base, context, files, FIXTURES, hasBanner, hits, until, verdictFor, worker } from './browser.ts';

test('an ordinary page is safe and shows no banner', async () => {
  const page = await context.newPage();
  await page.goto(`${base}/plain.html`);
  assert.equal((await verdictFor(`${base}/plain.html`)).level, 'safe');
  assert.equal(await hasBanner(page), false);
  await page.close();
});

test('a phishing-like login page is flagged, and the page cannot get rid of the banner', async () => {
  const page = await context.newPage();
  await page.goto(`${base}/login.html`);
  const verdict = await verdictFor(`${base}/login.html`);
  assert.equal(verdict.level, 'dangerous');
  const ids = verdict.findings.map((f) => f.id);
  for (const id of ['brand.assets.microsoft', 'brand.text.microsoft', 'js.anti-bot', 'js.exfil-chat', 'page.turnstile-login']) {
    assert.ok(ids.includes(id), `missing ${id} in ${ids.join(', ')}`);
  }

  await until('banner', () => hasBanner(page));
  const badge = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    return chrome.action.getBadgeText({ tabId: tab!.id! });
  }, `${base}/login.html`);
  assert.equal(badge, '!');

  await page.evaluate(() => document.querySelector('espresso-warning')!.remove());
  await until('banner to come back', () => hasBanner(page));
  await page.close();
});

test('lists come from their own sites, and a bad one does not replace a good one', async () => {
  const csv = (sites: number, name: string) => Array.from({ length: sites }, (_, i) => `${i + 1},${name}${i + 1}.invalid\r\n`).join('');
  const psl = readFileSync(new URL('../data/public_suffix_list.dat', import.meta.url), 'utf8');
  // The container has no network: the background gets the answers from the test server.
  await worker.evaluate((base) => {
    const g = globalThis as unknown as { fetch: typeof fetch; realFetch: typeof fetch };
    g.realFetch = g.fetch;
    g.fetch = (input, init) => g.realFetch(String(input).replace(/^https:\/\/[^/]+/, base), init);
  }, base);
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const update = async (popular: Buffer, suffixes: string) => {
    files.set('/top-1m.csv.zip', popular);
    files.set('/list/public_suffix_list.dat', suffixes);
    return options.evaluate(() => chrome.runtime.sendMessage({ type: 'update-lists' }));
  };
  const stored = () => worker.evaluate(async () => (await chrome.storage.local.get(['list:tranco', 'list:psl'])) as Record<string, string>);
  const forget = () => worker.evaluate(() => chrome.storage.local.remove('listTimes'));

  assert.deepEqual(await update(makeZip(csv(120_000, 'site')), psl), { ok: true, message: 'Lists updated.' });
  const good = await stored();
  assert.equal(good['list:psl'], psl);
  assert.equal(good['list:tranco']!.split('\n').length, 100_000);
  assert.ok(good['list:tranco']!.startsWith('site1.invalid\nsite2.invalid\n'));

  const before = hits.get('/list/public_suffix_list.dat');
  assert.equal((await update(makeZip(csv(120_000, 'other')), psl)).message, 'Lists already up to date.');
  assert.equal(hits.get('/list/public_suffix_list.dat'), before);

  await forget();
  assert.equal((await update(makeZip(csv(500, 'short')), psl.slice(0, 5000))).ok, false);
  assert.deepEqual(await stored(), good);

  // One that fails does not stop the other, and is tried again.
  assert.match((await update(makeZip(csv(120_000, 'other')), psl.slice(0, 5000))).error, /Public Suffix List/);
  assert.ok((await stored())['list:tranco']!.startsWith('other1.invalid'));
  assert.equal((await stored())['list:psl'], psl);
  assert.equal((await update(makeZip(csv(500, 'short')), psl)).message, 'Lists updated.');
  await worker.evaluate(async () => {
    const g = globalThis as unknown as { fetch: typeof fetch; realFetch: typeof fetch };
    g.fetch = g.realFetch;
    await chrome.storage.local.remove(['list:tranco', 'list:psl', 'listTimes']);
  });
  await options.close();
});

test('local only mode makes no requests, enhanced mode does', async () => {
  const port = new URL(base).port;
  files.set(
    '/kit.html',
    readFileSync(new URL('login.html', FIXTURES), 'utf8').replace(
      '</head>',
      `<script src="/same.js"></script><script src="http://cdn.test:${port}/cross.js"></script></head>`,
    ),
  );
  // Record every request that the background tries to make.
  await worker.evaluate(() => {
    const g = globalThis as unknown as { requests: string[]; fetch: typeof fetch };
    const original = g.fetch;
    g.requests = [];
    g.fetch = (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith('data:')) g.requests.push(url);
      return original(input, init);
    };
  });
  const requests = () => worker.evaluate(() => (globalThis as unknown as { requests: string[] }).requests);

  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);
  await popup.check('#advanced-view');
  const choose = async (mode: 'local' | 'enhanced') => {
    await popup.check(`input[value="${mode}"]`);
    await until('mode to be saved', () =>
      worker.evaluate(async (local) => ((await chrome.storage.local.get('settings')).settings as { localOnly?: boolean } | undefined)?.localOnly === local, mode === 'local'),
    );
  };
  const visit = async (host: string) => {
    hits.clear();
    const page = await context.newPage();
    await page.goto(`http://${host}:${port}/kit.html`);
    const verdict = await verdictFor(`http://${host}:${port}/kit.html`);
    await page.close();
    return verdict;
  };

  await choose('local');
  const local = await visit('login.unknown-site.test');
  assert.equal(local.level, 'dangerous');
  const update = await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'update-lists' }));
  assert.match(update.message, /local only/i);
  assert.deepEqual(await requests(), []);
  // The only downloads are those of the page itself.
  assert.equal(hits.get('/same.js'), 1);
  assert.equal(hits.get('/cross.js'), 1);

  await choose('enhanced');
  await visit('login.other-site.test');
  const made = await requests();
  assert.ok(made.some((u) => u.startsWith('https://data.iana.org/rdap/')), made.join(', '));
  assert.ok(made.some((u) => u.includes('crt.sh') && u.includes('other-site.test')), made.join(', '));
  assert.ok(!made.some((u) => u.includes('kit.html') || u.includes('login.other-site')), 'only the registrable domain may be sent');
  assert.equal(hits.get('/cross.js'), 2);
  await popup.close();
});

test('local only mode still reads same-origin scripts, from the cache', async () => {
  // The signature is only in the external file here.
  files.set('/clean.html', '<!doctype html><title>Login</title><script src="/same.js"></script><input type="password"><button>Sign in</button>');
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  hits.clear();
  const page = await context.newPage();
  await page.goto(`${base}/clean.html`);
  const verdict = await verdictFor(`${base}/clean.html`);
  assert.ok(verdict.findings.some((f) => f.id === 'js.anti-bot'), JSON.stringify(verdict.findings));
  assert.ok((hits.get('/same.js') ?? 0) <= 1);
  await page.close();
});

test('the welcome page offers the choice, enhanced by default', async () => {
  await until('welcome page at install', async () => context.pages().some((p) => p.url().endsWith('/ui/onboarding.html')));
  await worker.evaluate(() => chrome.storage.local.remove('settings'));
  const page = await context.newPage();
  await page.goto(new URL('/ui/onboarding.html', worker.url()).href);
  assert.equal(await page.isChecked('input[value="enhanced"]'), true);
  await page.check('input[value="local"]');
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await until('mode in the settings', () => options.isChecked('input[value="local"]'));
  assert.equal(await options.isDisabled('#rdap'), true);
  await options.close();
  await page.close();
});

test('the welcome page asks for access only when it is missing', async () => {
  const page = await context.newPage();
  const url = new URL('/ui/onboarding.html', worker.url()).href;
  await page.goto(url);
  await until('access status', async () => (await page.innerText('#status')).startsWith('✓'));
  assert.equal(await page.isVisible('#grant'), false);
  // Chromium always grants it to a test browser: answer as Firefox does after the install.
  await page.addInitScript(() => { chrome.permissions.contains = (async () => false) as typeof chrome.permissions.contains; });
  await page.goto(url);
  await until('access button', () => page.isVisible('#grant'));
  assert.equal(await page.isEnabled('#grant'), true);
  assert.equal(await page.innerText('#status'), '');
  await page.close();
});

test('a login saved on desktop is recognised on another site, on desktop and phone', async () => {
  const port = new URL(base).port;
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);

  const page = await context.newPage();
  const open = async (host: string, path: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.goto('about:blank');
    await page.goto(`http://${host}:${port}/${path}`);
    await page.bringToFront();
    return verdictFor(`http://${host}:${port}/${path}`);
  };

  await open('login.contoso.test', 'brand.html', 1280, 800);
  const saved = await popup.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: `${url}*` });
    return chrome.runtime.sendMessage({ type: 'save-reference', tabId: tab!.id, serviceId: null, serviceName: 'Contoso Tea', legitDomains: ['login.contoso.test'] });
  }, `http://login.contoso.test/`);
  assert.equal(saved.ok, true, JSON.stringify(saved));

  const visual = (v: Verdict) => v.findings.find((f) => f.id === 'visual.match');
  // A different host for each size, because verdictFor() waits by URL.
  for (const [i, [width, height]] of ([[1280, 800], [1600, 900], [390, 844], [360, 640]] as const).entries()) {
    const clone = await open(`clone${i}.test`, 'brand.html', width, height);
    assert.ok(visual(clone), `clone not recognised at ${width}x${height}`);
    assert.equal(clone.level, 'dangerous');
    await until('banner', () => hasBanner(page));
    const other = await open(`library${i}.test`, 'other.html', width, height);
    assert.equal(visual(other), undefined, `unrelated login matched at ${width}x${height}`);
    assert.notEqual(other.level, 'dangerous');
  }

  // Analysing again with the banner on screen must give the same result.
  await open('clone-again.test', 'brand.html', 390, 844);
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

test('a site that never finishes sending a script cannot hold back the warning', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: {} }));
  const port = new URL(base).port;
  files.set('/endless.js', '// harmless');
  files.set(
    '/slow.html',
    readFileSync(new URL('login.html', FIXTURES), 'utf8').replace('</head>', `<script src="http://cdn.test:${port}/endless.js"></script></head>`),
  );
  const url = `http://slow.test:${port}/slow.html`;
  const page = await context.newPage();
  await page.goto(url);
  const first = await verdictFor(url, { early: true });
  assert.equal(first.level, 'dangerous');
  assert.equal(first.pending, true, 'the first verdict must not wait for the download');
  await until('banner', () => hasBanner(page));
  // The download is given up, and the final verdict arrives.
  assert.equal((await verdictFor(url)).level, 'dangerous');
  assert.equal(hits.get('/endless.js'), 2);
  await page.close();
});

test('the password step is analysed again, also on a page that never stops changing', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  files.set(
    '/steps.html',
    `<!doctype html><title>Login</title><p id="text">Welcome</p><input type="email"><button>Next</button>
    <script>
      setInterval(() => document.body.classList.toggle('tick'), 50);
      document.querySelector('button').onclick = () => {
        document.querySelector('input').type = 'password';
        document.querySelector('#text').textContent = 'Your session has expired';
      };
    </script>`,
  );
  const url = `http://steps.test:${new URL(base).port}/steps.html`;
  const page = await context.newPage();
  await page.goto(url);
  const phrases = (v: Verdict) => v.findings.some((f) => f.id === 'page.phrases');
  assert.equal(phrases(await verdictFor(url)), false);
  await page.click('button');
  await until('analysis of the password step', async () => phrases(await verdictFor(url)));
  await page.close();
});

test('the page cannot clear the badge by changing its address', async () => {
  const url = `http://badge.test:${new URL(base).port}/login.html`;
  const page = await context.newPage();
  await page.goto(url);
  await verdictFor(url);
  await until('banner', () => hasBanner(page));
  await page.evaluate(() => history.pushState(null, '', '/login.html?step=2'));
  await new Promise((r) => setTimeout(r, 500));
  const badge = await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'http://badge.test/*' });
    return chrome.action.getBadgeText({ tabId: tab!.id! });
  });
  assert.equal(badge, '!');
  await page.close();
});

test('login pages added from the settings are learned for computer and phone, then the password step', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const port = new URL(base).port;
  // The same page, which then asks for the password in place of the e-mail.
  files.set(
    '/two-steps.html',
    readFileSync(new URL('brand.html', FIXTURES), 'utf8').replace(
      '</main>',
      `</main><script>
        document.querySelector('button').onclick = () => {
          document.querySelector('main').style.background = '#123a5a';
          document.querySelector('input').type = 'password';
          document.querySelector('p').remove();
        };
      </script>`,
    ),
  );
  interface Saved { id: string; name: string; builtin: boolean; legitDomains: string[]; references: Array<{ viewport: { width: number }; passwordStep?: boolean }> }
  const services = () => worker.evaluate(async () => (await chrome.storage.local.get('services')).services as Saved[]);
  // Forget the same login saved by an earlier test.
  await worker.evaluate((kept) => chrome.storage.local.set({ services: kept }), (await services()).filter((s) => s.id === 'microsoft') as never);

  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const bad = `http://kit.test:${port}/login.html`;
  await options.fill('#new-urls', [`http://login.teabank.test:${port}/two-steps.html`, bad, 'not an address'].join('\n'));
  const pagesBefore = context.pages().length;
  options.on('dialog', (d) => void d.accept());
  await options.click('#learn');
  await approve('login.teabank.test');
  await approve('kit.test');
  await until('end of the list', async () => (await options.inputValue('#new-urls')).includes('kit.test') && options.isEnabled('#learn'));
  const log = await options.locator('#learn-log li').allInnerTexts();
  assert.match(log[0]!, /✓ saved as Teabank \(login\.teabank\.test\), computer and phone layout$/);
  assert.match(log[1]!, /✗ .*suspicious/);
  assert.match(log[2]!, /✗/);
  assert.equal(await options.inputValue('#new-urls'), `${bad}\nnot an address`);
  assert.equal(context.pages().length, pagesBefore, 'the windows must close by themselves');

  const all = await services();
  const saved = all.find((s) => s.name === 'Teabank')!;
  assert.equal(all.filter((s) => !s.builtin).length, 1);
  const tea = async () => (await services()).find((s) => s.id === saved.id)!;
  assert.deepEqual(saved.legitDomains, ['login.teabank.test']);
  const widths = saved.references.map((r) => r.viewport.width);
  // The screen of headless Chromium is 800 pixels wide, so the large window cannot be larger.
  assert.ok(widths.some((w) => w >= 600) && widths.some((w) => w < 500), widths.join(', '));

  // The user signs in as usual, and the second step is learned too.
  const login = await context.newPage();
  await login.goto(`http://login.teabank.test:${port}/two-steps.html`);
  await verdictFor(`http://login.teabank.test:${port}/two-steps.html`);
  await login.click('button');
  await until('password step', async () => (await tea()).references.some((r) => r.passwordStep));
  await login.close();

  const copyUrl = `http://teabank-copy.test:${port}/two-steps.html`;
  const page = await context.newPage();
  await page.goto(copyUrl);
  const matched = (v: Verdict) => v.findings.some((f) => f.id === 'visual.match' && f.message.includes('Teabank'));
  assert.ok(matched(await verdictFor(copyUrl)));

  // Saving the copy under the same service must not make it official.
  const save = await options.evaluate(async (serviceId) => {
    const [tab] = await chrome.tabs.query({ url: 'http://teabank-copy.test/*' });
    return chrome.runtime.sendMessage({ type: 'save-reference', tabId: tab!.id, serviceId, serviceName: '', legitDomains: ['login.teabank.test'] });
  }, saved.id);
  assert.equal(save.ok, false);
  assert.match(save.error, /teabank-copy\.test/);
  assert.deepEqual((await tea()).legitDomains, ['login.teabank.test']);

  // The simple view says what is known, the advanced one can edit it.
  assert.deepEqual(await options.locator('#services .card', { hasText: 'Teabank' }).locator('.chip').allInnerTexts(), ['✓ computer', '✓ phone', '✓ password page']);
  await options.check('#advanced-view');
  const card = options.locator('#services .card', { hasText: 'Teabank' });
  await card.locator('summary').click();
  await card.locator('input[type="text"]').first().fill('Tea Bank');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await until('new name', async () => (await tea()).name === 'Tea Bank');
  assert.ok((await tea()).references.length >= 3);
  await page.close();
  await options.close();
});

test('the calibration measures a protected login as if it were unknown, and saves nothing', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true, advancedView: true } }));
  const port = new URL(base).port;
  const services = () => worker.evaluate(async () => JSON.stringify((await chrome.storage.local.get('services')).services));
  const before = await services();
  assert.match(before, /login\.teabank\.test/);

  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  await options.fill('#calibrate-urls', [`http://login.teabank.test:${port}/login.html?user=me`, `http://login.library.test:${port}/other.html`].join('\n'));
  await options.click('#calibrate');
  await until('report', () => options.isEnabled('#calibrate-export'));
  const [download] = await Promise.all([options.waitForEvent('download'), options.click('#calibrate-export')]);
  const report = JSON.parse(readFileSync(await download.path(), 'utf8'));
  const samples = report.samples as Sample[];
  assert.equal(samples.length, 4);
  // On a protected host the same page is "official": here it must not be.
  assert.ok(samples[0]!.score >= 65 && !samples[0]!.findings.some((f) => f.id === 'service.legit'), JSON.stringify(samples[0]!.findings));
  assert.notEqual(samples[0]!.closest?.service, 'Tea Bank');
  assert.equal(samples[0]!.page, `http://login.teabank.test:${port}/login.html`, 'no parameters in the report');
  assert.ok(samples[2]!.score < 35);
  assert.ok(samples[2]!.viewport.width > samples[3]!.viewport.width);
  assert.match(await options.innerText('#calibrate-summary'), /4 pages measured, 2 would raise a false alarm/);
  assert.equal(await services(), before);
  await options.close();
});

test('the simple popup gives advice, the advanced one the score', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const url = `http://advice.test:${new URL(base).port}/login.html`;
  const page = await context.newPage();
  await page.goto(url);
  const verdict = await verdictFor(url);
  await page.close();

  const popup = await context.newPage();
  await popup.goto(new URL('/ui/popup.html', worker.url()).href);
  // In a tab the popup looks at itself, so give this tab the verdict of the other page.
  await popup.evaluate(async (v) => {
    const tab = await chrome.tabs.getCurrent();
    await chrome.storage.session.set({ [`verdict:${tab!.id}`]: v });
  }, verdict);
  await until('advice', async () => (await popup.innerText('#verdict')).includes('Do not type your password'));
  const simple = await popup.innerText('main');
  assert.doesNotMatch(simple, /score|\(\+\d+\)|aadcdn/i);
  assert.equal(await popup.isVisible('#protect'), false, 'a bad page must not be offered for protection');

  await popup.check('#advanced-view');
  await until('score', async () => (await popup.innerText('#verdict')).includes(`score ${verdict.score}`));
  assert.match(await popup.innerText('#verdict'), /aadcdn/);
  await popup.close();
});

test('the popup offers to analyse only websites', async () => {
  const popup = await context.newPage();
  const url = new URL('/ui/popup.html', worker.url()).href;
  // In a tab the popup looks at itself, a page of the extension.
  await popup.goto(url);
  await until('explanation', async () => (await popup.innerText('#verdict')).includes('checks only websites'));
  assert.equal(await popup.isVisible('#reanalyze'), false);
  await popup.check('#advanced-view');
  assert.equal(await popup.isVisible('#save-ref'), false);
  assert.match(await popup.innerText('#verdict'), /checks only websites/);
  await popup.uncheck('#advanced-view');

  await popup.addInitScript(() => {
    chrome.tabs.query = (async () => [{ id: 999999, url: 'https://new.test/' }]) as unknown as typeof chrome.tabs.query;
  });
  await popup.goto(url);
  await until('invitation', async () => (await popup.innerText('#verdict')).includes('has not been checked yet'));
  assert.equal(await popup.isVisible('#reanalyze'), true);
  await popup.close();
});

test('the policy of our pages blocks code, images and styles from elsewhere', async () => {
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const blocked = await options.evaluate(async (base) => {
    const found: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => found.push(e.effectiveDirective));
    const add = (tag: string, props: object) => document.body.append(Object.assign(document.createElement(tag), props));
    add('img', { src: `${base}/x.png` });
    add('script', { src: `${base}/same.js` });
    add('script', { textContent: 'document.title = "hacked"' });
    add('style', { textContent: 'body { display: none }' });
    add('iframe', { src: `${base}/plain.html` });
    await new Promise((r) => setTimeout(r, 500));
    return [...new Set(found)].sort();
  }, base);
  assert.deepEqual(blocked, ['frame-src', 'img-src', 'script-src-elem', 'style-src-elem']);
  assert.notEqual(await options.title(), 'hacked');
  await options.close();
});
