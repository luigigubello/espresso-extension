// Loads dist/chrome in headless Chromium, with a small web server, for the test
// file that imports it. Each file has its own process and browser, so files run
// in parallel. The container has no network: everything is served from 127.0.0.1
// and RDAP/CT lookups fail (which must be harmless).

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page, type Worker } from 'playwright-core';
import type { Verdict } from '../src/shared/types.ts';

const EXTENSION = fileURLToPath(new URL('../dist/chrome', import.meta.url));
export const FIXTURES = new URL('./fixtures/', import.meta.url);

export const files = new Map<string, string | Buffer>([
  ['/login.html', readFileSync(new URL('login.html', FIXTURES), 'utf8')],
  ['/plain.html', readFileSync(new URL('plain.html', FIXTURES), 'utf8')],
  ['/brand.html', readFileSync(new URL('brand.html', FIXTURES), 'utf8')],
  ['/other.html', readFileSync(new URL('other.html', FIXTURES), 'utf8')],
]);

// An external script with a visible signature, on the page's own host and on another one.
// Nothing calls it: this browser is a robot too.
const KIT_JS = 'function hide() { if (navigator.webdriver) location.href = "about:blank"; }';
files.set('/same.js', KIT_JS);
files.set('/cross.js', KIT_JS);
export const hits = new Map<string, number>();

let server: Server;
/** A test file can change it before the browser starts. */
export const launch = { language: 'en' };
export let base: string;
export let context: BrowserContext;
export let worker: Worker;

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
    env: { ...process.env, LANGUAGE: launch.language } as Record<string, string>,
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

export async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>): Promise<T> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

export const hasBanner = (page: Page) => page.evaluate(() => !!document.querySelector('espresso-warning'));

/** The final verdict, after the network lookups. */
export function verdictFor(url: string, { early = false } = {}): Promise<Verdict> {
  return until(`verdict for ${url}`, () =>
    worker.evaluate(async ([u, early]) => {
      const all = await chrome.storage.session.get(null);
      const verdicts = Object.entries(all).filter(([k]) => k.startsWith('verdict:')).map(([, v]) => v as Verdict);
      return verdicts.find((v) => v.url === u && (early || !v.pending)) ?? null;
    }, [url, early] as const),
  );
}

/** Centre of a button of the banner or of the password question. The shadow root is closed, so go through CDP. */
export async function bannerButton(page: Page, label: string): Promise<{ x: number; y: number }> {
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

/** Presses "Approve" in the window opened to learn the login of `host`. */
export async function approve(host: string, label = 'Approve'): Promise<Page> {
  const page = await until(`question on ${host}`, async () => {
    for (const p of context.pages()) {
      if (new URL(p.url()).hostname === host && (await p.evaluate(() => !!document.querySelector('espresso-approve')).catch(() => false))) return p;
    }
    return null;
  });
  // Our boxes are hidden for a moment while the page is analysed: a click may go through.
  const box = await page.$('espresso-approve');
  await until('answer', async () => {
    const { x, y } = await bannerButton(page, label);
    await page.mouse.click(x, y);
    await new Promise((r) => setTimeout(r, 400));
    return !(await box?.evaluate((e) => e.isConnected).catch(() => false));
  });
  return page;
}

/** Fills the window to add a login page and presses "Add". */
export async function addLogin(options: Page, name: string, url: string): Promise<void> {
  if (!(await options.isVisible('#login-window'))) await options.click('#new-login');
  await until('window', async () => (await options.isVisible('#login-how-done')) || options.isVisible('#login-form'));
  if (await options.isVisible('#login-how-done')) await options.click('#login-how-done');
  await options.fill('#login-name', name);
  await options.fill('#login-url', url);
  await options.click('#login-add');
}

/** What the settings say when the page opened by addLogin() is closed. */
export async function addedLogin(options: Page): Promise<string> {
  await until('end', () => options.locator('#login-add').isEnabled());
  return (await options.textContent('#learn-status')) ?? '';
}

export const portOf = () => new URL(base).port;
