// Loads dist/chrome in headless Chromium and checks the flows that unit tests
// cannot reach. Run with ./dev e2e: the container has no network, so everything
// is served from 127.0.0.1 and RDAP/CT lookups fail (which must be harmless).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page, type Worker } from 'playwright-core';
import type { Sample, Verdict } from '../src/shared/types.ts';

const EXTENSION = fileURLToPath(new URL('../dist/chrome', import.meta.url));
const FIXTURES = new URL('./fixtures/', import.meta.url);

const files = new Map<string, string>([
  ['/login.html', readFileSync(new URL('login.html', FIXTURES), 'utf8')],
  ['/plain.html', readFileSync(new URL('plain.html', FIXTURES), 'utf8')],
  ['/brand.html', readFileSync(new URL('brand.html', FIXTURES), 'utf8')],
  ['/other.html', readFileSync(new URL('other.html', FIXTURES), 'utf8')],
]);

// An external script with a visible signature, on the page's own host and on another one.
const KIT_JS = 'if (navigator.webdriver) { /* anti-bot */ }';
files.set('/same.js', KIT_JS);
files.set('/cross.js', KIT_JS);
const hits = new Map<string, number>();

let server: Server;
let base: string;
let context: BrowserContext;
let worker: Worker;

before(async () => {
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const body = files.get(path);
    hits.set(path, (hits.get(path) ?? 0) + 1);
    if (path === '/endless.js' && hits.get(path)! > 1) {
      // The page gets its script; the extension gets a download that never ends.
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.write('// ');
      return;
    }
    res.writeHead(body === undefined ? 404 : 200, {
      'content-type': path.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8',
      'cache-control': path.endsWith('.js') ? 'max-age=600' : 'no-store',
    });
    res.end(body ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'espresso-')), {
    viewport: null, // real window sizes: the extension opens a narrow window to see the phone layout
    channel: 'chromium', // full Chromium in new headless mode, which supports extensions
    // Chromium's own sandbox needs privileges that the container does not have.
    args: ['--no-sandbox', `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--host-resolver-rules=MAP *.test 127.0.0.1'],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
});

after(async () => {
  await context?.close();
  server?.closeAllConnections();
  server?.close();
});

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>): Promise<T> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

const hasBanner = (page: Page) => page.evaluate(() => !!document.querySelector('espresso-warning'));

/** The final verdict, after the network lookups. */
function verdictFor(url: string, { early = false } = {}): Promise<Verdict> {
  return until(`verdict for ${url}`, () =>
    worker.evaluate(async ([u, early]) => {
      const all = await chrome.storage.session.get(null);
      const verdicts = Object.entries(all).filter(([k]) => k.startsWith('verdict:')).map(([, v]) => v as Verdict);
      return verdicts.find((v) => v.url === u && (early || !v.pending)) ?? null;
    }, [url, early] as const),
  );
}

/** Centre of a banner button. The shadow root is closed, so go through CDP. */
async function bannerButton(page: Page, label: string): Promise<{ x: number; y: number }> {
  interface Node { nodeId: number; nodeName: string; nodeValue?: string; children?: Node[]; shadowRoots?: Node[]; contentDocument?: Node }
  const cdp = await context.newCDPSession(page);
  const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: Node };
  const find = (n: Node): Node | undefined => {
    if (n.nodeName === 'BUTTON' && n.children?.some((c) => c.nodeValue === label)) return n;
    for (const c of [...(n.shadowRoots ?? []), ...(n.children ?? [])]) {
      const hit = find(c);
      if (hit) return hit;
    }
    return undefined;
  };
  const button = find(root);
  assert.ok(button, `button "${label}" not found`);
  const { model } = await cdp.send('DOM.getBoxModel', { nodeId: button.nodeId });
  const [x1, y1, , , x3, y3] = model.border as [number, number, number, number, number, number];
  return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 };
}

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

test('lists are downloaded, verified and refused when a checksum is wrong', async () => {
  const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
  const publish = (generatedAt: string, feed: string, feedHash = sha256(feed)) => {
    files.set('/lists/feed.txt', feed);
    files.set('/lists/manifest.json', JSON.stringify({ generatedAt, files: { feed: { path: 'feed.txt', sha256: feedHash, entries: 1 } } }));
  };
  await worker.evaluate((url) => chrome.storage.local.set({ settings: { listsBaseUrl: url } }), `${base}/lists/`);
  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const update = () => options.evaluate(() => chrome.runtime.sendMessage({ type: 'update-lists' }));
  const storedFeed = () => worker.evaluate(async () => (await chrome.storage.local.get('list:feed'))['list:feed']);

  publish('2026-01-01T00:00:00Z', 'evil.invalid');
  assert.equal((await update()).ok, true);
  assert.equal(await storedFeed(), 'evil.invalid');

  publish('2026-01-02T00:00:00Z', 'tampered.invalid', sha256('something else'));
  const res = await update();
  assert.equal(res.ok, false);
  assert.match(res.error, /checksum/i);
  assert.equal(await storedFeed(), 'evil.invalid');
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
  interface Saved { id: string; name: string; legitDomains: string[]; references: Array<{ viewport: { width: number }; passwordStep?: boolean }> }
  const services = () => worker.evaluate(async () => (await chrome.storage.local.get('services')).services as Saved[]);
  // Forget the same login saved by an earlier test.
  await worker.evaluate((kept) => chrome.storage.local.set({ services: kept }), (await services()).filter((s) => s.id === 'microsoft') as never);

  const options = await context.newPage();
  await options.goto(new URL('/ui/options.html', worker.url()).href);
  const bad = `http://kit.test:${port}/login.html`;
  await options.fill('#new-urls', [`http://login.teabank.test:${port}/two-steps.html`, bad, 'not an address'].join('\n'));
  const pagesBefore = context.pages().length;
  await options.click('#learn');
  await until('end of the list', async () => (await options.inputValue('#new-urls')).includes('kit.test') && options.isEnabled('#learn'));
  const log = await options.locator('#learn-log li').allInnerTexts();
  assert.match(log[0]!, /✓ saved as Teabank \(login\.teabank\.test\), computer and phone layout$/);
  assert.match(log[1]!, /✗ .*suspicious/);
  assert.match(log[2]!, /✗/);
  assert.equal(await options.inputValue('#new-urls'), `${bad}\nnot an address`);
  assert.equal(context.pages().length, pagesBefore, 'the windows must close by themselves');

  const all = await services();
  assert.deepEqual(all.map((s) => s.name), ['Microsoft', 'Teabank']);
  const saved = all[1]!;
  assert.deepEqual(saved.legitDomains, ['login.teabank.test']);
  const widths = saved.references.map((r) => r.viewport.width);
  // The screen of headless Chromium is 800 pixels wide, so the large window cannot be larger.
  assert.ok(widths.some((w) => w >= 600) && widths.some((w) => w < 500), widths.join(', '));

  // The user signs in as usual, and the second step is learned too.
  const login = await context.newPage();
  await login.goto(`http://login.teabank.test:${port}/two-steps.html`);
  await verdictFor(`http://login.teabank.test:${port}/two-steps.html`);
  await login.click('button');
  await until('password step', async () => (await services())[1]!.references.some((r) => r.passwordStep));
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
  assert.deepEqual((await services())[1]!.legitDomains, ['login.teabank.test']);

  // The simple view says what is known, the advanced one can edit it.
  assert.deepEqual(await options.locator('#services .card').nth(1).locator('.chip').allInnerTexts(), ['✓ computer', '✓ phone', '✓ password page']);
  await options.check('#advanced-view');
  const card = options.locator('#services .card').nth(1);
  await card.locator('input[type="text"]').first().fill('Tea Bank');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await until('new name', async () => (await services())[1]!.name === 'Tea Bank');
  assert.ok((await services())[1]!.references.length >= 3);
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
  const { x, y } = await bannerButton(page, 'Not phishing');
  const [confirm] = await Promise.all([context.waitForEvent('page'), page.mouse.click(x, y)]);
  await confirm.waitForLoadState();
  assert.equal(await confirm.innerText('#frame-host'), 'kit.test');
  await confirm.click('#confirm');
  await until('banner to disappear', async () => !(await hasBanner(page)));
  assert.deepEqual(await worker.evaluate(async () => (await chrome.storage.local.get('falsePositives')).falsePositives), ['portal.test > kit.test']);
  await worker.evaluate(() => chrome.storage.local.remove('falsePositives'));
  await page.close();
});

test('frames without an address are analysed, hidden ones are ignored', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const port = new URL(base).port;
  const login = readFileSync(new URL('login.html', FIXTURES), 'utf8').replace(/<!--.*?-->/s, '').replaceAll('"', '&quot;');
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
  await options.click('#learn');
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

// Last: it leaves 127.0.0.1 in the false positive list.
test('"Not phishing" needs a confirmation on an extension page', async () => {
  const page = await context.newPage();
  await page.goto(`${base}/login.html`);
  await until('banner', () => hasBanner(page));
  const { x, y } = await bannerButton(page, 'Not phishing');
  const [confirm] = await Promise.all([context.waitForEvent('page'), page.mouse.click(x, y)]);
  await confirm.waitForLoadState();
  assert.equal(await confirm.innerText('#host'), '127.0.0.1');

  const falsePositives = () =>
    worker.evaluate(async () => ((await chrome.storage.local.get('falsePositives')).falsePositives ?? []) as string[]);
  assert.deepEqual(await falsePositives(), [], 'the click on the banner alone must not trust the site');

  await confirm.click('#confirm');
  await until('false positive', async () => (await falsePositives()).includes('127.0.0.1'));
  await until('banner to disappear', async () => !(await hasBanner(page)));
  await page.close();
});
