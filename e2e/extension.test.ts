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
import type { Verdict } from '../src/shared/types.ts';

const EXTENSION = fileURLToPath(new URL('../dist/chrome', import.meta.url));
const FIXTURES = new URL('./fixtures/', import.meta.url);

const files = new Map<string, string>([
  ['/login.html', readFileSync(new URL('login.html', FIXTURES), 'utf8')],
  ['/plain.html', readFileSync(new URL('plain.html', FIXTURES), 'utf8')],
]);

let server: Server;
let base: string;
let context: BrowserContext;
let worker: Worker;

before(async () => {
  server = createServer((req, res) => {
    const body = files.get(new URL(req.url ?? '/', 'http://x').pathname);
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'espresso-')), {
    channel: 'chromium', // full Chromium in new headless mode, which supports extensions
    // Chromium's own sandbox needs privileges that the container does not have.
    args: ['--no-sandbox', `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
});

after(async () => {
  await context?.close();
  server?.close();
});

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>): Promise<T> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

const hasBanner = (page: Page) => page.evaluate(() => !!document.querySelector('espresso-warning'));

function verdictFor(url: string): Promise<Verdict> {
  return until(`verdict for ${url}`, () =>
    worker.evaluate(async (u) => {
      const all = await chrome.storage.session.get(null);
      const hit = Object.entries(all).find(([k, v]) => k.startsWith('verdict:') && (v as { url: string }).url === u);
      return (hit?.[1] ?? null) as Verdict | null;
    }, url),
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
