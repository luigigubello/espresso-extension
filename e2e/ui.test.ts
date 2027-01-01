// The quality of the interface, measured on every page, in both themes and on
// computer and phone sizes: contrast, size of the controls, text that does not
// fit, and a focus ring that is complete and even. The limits are those of
// WCAG 2.2 AA. It also leaves pictures of every page in dist/ui/, to look at.

import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { CDPSession, Page } from 'playwright-core';
import { context, portOf, until, verdictFor, worker } from './browser.ts';

const PICTURES = fileURLToPath(new URL('../dist/ui/', import.meta.url));
rmSync(PICTURES, { recursive: true, force: true });
mkdirSync(PICTURES, { recursive: true });

const THEMES = ['light', 'dark'] as const;
const COMPUTER = { width: 1100, height: 800 };
const PHONE = { width: 360, height: 740 };

interface Screen {
  name: string;
  path: string;
  sizes: Array<typeof COMPUTER>;
  /** Italian texts are longer. */
  language?: 'it';
  prepare?: (page: Page) => Promise<unknown>;
}

const openService = (page: Page) => page.locator('#services .card', { hasText: 'Microsoft' }).locator('summary').click();
const listed = (page: Page) => until('services', async () => (await page.locator('#services .card').count()) >= 6);

const SCREENS: Screen[] = [
  { name: 'settings', path: 'options.html', sizes: [COMPUTER, PHONE], prepare: async (page) => (await listed(page), await openService(page)) },
  {
    name: 'settings-advanced', path: 'options.html', sizes: [COMPUTER, PHONE],
    prepare: async (page) => {
      await page.check('#advanced-view');
      await listed(page);
      await openService(page);
    },
  },
  {
    name: 'search', path: 'options.html', sizes: [COMPUTER, PHONE],
    prepare: async (page) => {
      await listed(page);
      await page.click('#search-services');
      await until('results', async () => (await page.locator('#search-results li').count()) >= 7);
      await page.locator('#search-results li', { hasText: 'Microsoft' }).locator('[aria-expanded]').click();
    },
  },
  {
    name: 'add-login', path: 'options.html', sizes: [COMPUTER, PHONE],
    prepare: async (page) => {
      await listed(page);
      await page.click('#new-login');
      if (await page.isVisible('#login-how-done')) await page.click('#login-how-done');
    },
  },
  { name: 'popup', path: 'popup.html', sizes: [{ width: 360, height: 600 }], prepare: showVerdict },
  {
    name: 'popup-advanced', path: 'popup.html', sizes: [{ width: 360, height: 900 }],
    prepare: async (page) => {
      await showVerdict(page);
      await page.check('#advanced-view');
      await page.locator('#save-ref > summary').click();
    },
  },
  { name: 'welcome', path: 'onboarding.html', sizes: [COMPUTER, PHONE] },
  { name: 'confirm', path: 'confirm.html', sizes: [COMPUTER, PHONE] },
];

async function showVerdict(page: Page): Promise<void> {
  await page.waitForSelector('#advanced-view'); // it has read which tab is active, and another one can open
  const url = `http://quality.test:${portOf()}/login.html`;
  const site = await context.newPage();
  await site.goto(url);
  const verdict = await verdictFor(url);
  await site.close();
  await page.evaluate(async (v) => {
    const tab = await chrome.tabs.getCurrent();
    await chrome.storage.session.set({ [`verdict:${tab!.id}`]: v });
  }, verdict);
  await until('advice', () => page.locator('.advice').isVisible());
}

async function open({ path, prepare, language }: Screen, theme: (typeof THEMES)[number], size: typeof COMPUTER, scale = 1): Promise<{ page: Page; cdp: CDPSession }> {
  await worker.evaluate((language) =>
    chrome.storage.local.set({
      settings: { localOnly: true, language: language ?? '', removedServices: ['tiktok'] },
      falsePositives: [{ key: 'intranet.company.test', trustedAt: 1_700_000_000_000, score: 70, findings: [{ id: 'x', weight: 70, plain: 'It looks like Microsoft.', message: 'It looks like Microsoft.' }] }],
    }), language,
  );
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: scale, mobile: false });
  await page.goto(new URL(`/ui/${path}`, worker.url()).href);
  await until('texts', () => page.evaluate(() => [...document.querySelectorAll('[data-i18n]')].every((e) => e.textContent)));
  await prepare?.(page);
  return { page, cdp };
}

/** Colours as the browser paints them, for the functions below. Runs in the page. */
function installTools(): void {
  type Rgba = [number, number, number, number];
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (color: string): Rgba => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!, a! / 255];
  };
  /** What is behind the content of `e`. */
  const background = (e: Element | null): Rgba => {
    if (!e) return rgba(getComputedStyle(document.documentElement).colorScheme === 'dark' ? '#121212' : '#fff');
    const top = rgba(getComputedStyle(e).backgroundColor);
    if (top[3] === 1) return top;
    const below = background(e.parentElement);
    return [0, 1, 2].map((i) => top[i]! * top[3] + below[i]! * (1 - top[3])).concat(1) as Rgba;
  };
  const light = (c: Rgba) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: Rgba, b: Rgba) => {
    const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
    return (x! + 0.05) / (y! + 0.05);
  };
  const describe = (e: Element) => `<${e.tagName.toLowerCase()}${e.id ? ` id=${e.id}` : ''}${e.className ? ` class="${e.className}"` : ''}> "${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 40)}"`;
  Object.assign(window, { tools: { rgba, background, contrast, describe } });
}
declare const tools: {
  rgba: (color: string) => [number, number, number, number];
  background: (e: Element | null) => [number, number, number, number];
  contrast: (a: number[], b: number[]) => number;
  describe: (e: Element) => string;
};

/** Every problem that can be seen without touching anything. */
function findProblems(): string[] {
  const problems: string[] = [];
  const dialog = document.querySelector('dialog[open]');
  for (const e of (dialog ?? document.body).querySelectorAll<HTMLElement>('*')) {
    if (!e.checkVisibility({ visibilityProperty: true }) || e.closest('svg') || e.matches('option, .button input')) continue;
    const style = getComputedStyle(e);
    const box = e.getBoundingClientRect();
    const say = (what: string) => problems.push(`${tools.describe(e)}: ${what}`);
    const disabled = !!e.closest(':disabled');

    const field = e.matches('input:not([type=checkbox], [type=radio], [type=file]), textarea, select');
    const hasText = field || [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
    if (hasText && !disabled) {
      const text = tools.contrast(tools.rgba(style.color), tools.background(e));
      if (text < 4.5) say(`text contrast ${text.toFixed(2)}`);
    }
    if (field && !disabled) {
      const border = tools.contrast(tools.rgba(style.borderTopColor), tools.background(e.parentElement));
      if (border < 3) say(`border contrast ${border.toFixed(2)}`);
      if ((e as HTMLInputElement).placeholder) {
        const placeholder = tools.contrast(tools.rgba(getComputedStyle(e, '::placeholder').color), tools.background(e));
        if (placeholder < 4.5) say(`placeholder contrast ${placeholder.toFixed(2)}`);
      }
    }

    if (e.matches('button, summary, .button')) {
      if (!e.innerText.trim() && !(e.querySelector('svg') && e.getAttribute('aria-label'))) say('a control without a text');
      if (!e.matches('.link') && (box.width < 24 || box.height < 24)) say(`too small: ${box.width}×${box.height}`);
    }
    if (style.overflowX !== 'auto' && e.scrollWidth > e.clientWidth + 1 && e.clientWidth && !field) say('the content does not fit');
    if (box.left < -0.5 || box.right > document.documentElement.clientWidth + 0.5) say('out of the window');
  }
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) problems.push('the page scrolls sideways');
  return problems;
}

/** The problems of the ring around what has the focus, or where the keyboard is: out of the page, or back where it started. */
function checkFocus(): 'outside' | 'again' | string[] {
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body || active.tagName === 'DIALOG') return 'outside';
  const w = window as unknown as { seen?: Set<Element> };
  w.seen ??= new Set();
  if (w.seen.has(active)) return 'again';
  w.seen.add(active);

  const problems: string[] = [];
  const e = active.closest<HTMLElement>('.button') ?? active; // the input of a file is invisible
  const style = getComputedStyle(e);
  const width = parseFloat(style.outlineWidth);
  const reach = width + parseFloat(style.outlineOffset);
  if (style.outlineStyle !== 'solid' || width < 2) problems.push(`no ring: ${style.outline}`);
  // An outline does not go around a shadow: it would be drawn over it.
  const outside = style.boxShadow !== 'none' && !style.boxShadow.includes('inset');
  if (outside) problems.push('the ring crosses the shadow');

  const inner = reach <= 0;
  const around = inner ? tools.background(e) : tools.background(e.parentElement);
  const contrast = tools.contrast(tools.rgba(style.outlineColor), around);
  if (contrast < 3) problems.push(`ring contrast ${contrast.toFixed(2)}`);

  const box = e.getBoundingClientRect();
  const ring = { left: box.left - reach, top: box.top - reach, right: box.right + reach, bottom: box.bottom + reach };
  for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflowX === 'visible') continue;
    const r = p.getBoundingClientRect();
    const clip = { left: r.left + p.clientLeft, top: r.top + p.clientTop, right: r.left + p.clientLeft + p.clientWidth, bottom: r.top + p.clientTop + p.clientHeight };
    if (ring.left < clip.left - 0.5 || ring.top < clip.top - 0.5 || ring.right > clip.right + 0.5 || ring.bottom > clip.bottom + 0.5) problems.push(`the ring is cut by ${tools.describe(p)}`);
  }
  const over = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height / 2, 20));
  if (!over || !(e.contains(over) || over.contains(e))) problems.push(`hidden by ${over ? tools.describe(over) : 'the edge of the window'}`);
  return problems.map((p) => `${tools.describe(e)}: ${p}`);
}

/** What the user can press or fill, and the Tab key has never reached. */
function findUnreached(): string[] {
  const { seen } = window as unknown as { seen?: Set<Element> };
  const root = document.querySelector('dialog[open]') ?? document.body;
  return [...root.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary')]
    .filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.matches(':disabled, input[type=radio]:not(:checked)') && !seen?.has(e))
    .map((e) => `${tools.describe(e)}: the keyboard does not reach it`);
}

/** Goes around the whole page with the Tab key, wherever it starts. */
async function tabAround(page: Page): Promise<string[]> {
  const problems: string[] = [];
  let outside = 0; // in a row: the keyboard leaves the page at the end, and comes back
  for (let i = 0; i < 300 && outside < 5; i++) {
    await page.keyboard.press('Tab');
    const found = await page.evaluate(checkFocus);
    if (found === 'again') break;
    outside = found === 'outside' ? outside + 1 : 0;
    if (found !== 'outside') problems.push(...found);
  }
  return [...problems, ...(await page.evaluate(findUnreached))];
}

const ITALIAN = SCREENS.map((s): Screen => ({ ...s, name: `${s.name}-it`, sizes: s.sizes.slice(-1), language: 'it' }));

for (const screen of [...SCREENS, ...ITALIAN]) {
  test(`${screen.name} is easy to read and to use, in both themes`, async () => {
    const problems: string[] = [];
    for (const theme of THEMES) {
      for (const size of screen.sizes) {
        const { page, cdp } = await open(screen, theme, size);
        const where = `${screen.name}-${theme}-${size.width}`;
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), theme, 'it follows the system');
        await page.evaluate(installTools);
        problems.push(...(await page.evaluate(findProblems)).map((p) => `${where}: ${p}`));
        const { data } = await cdp.send('Page.captureScreenshot', { captureBeyondViewport: !(await page.$('dialog[open]')) });
        writeFileSync(`${PICTURES}${where}.png`, Buffer.from(data, 'base64'));

        problems.push(...(await tabAround(page)).map((p) => `${where}: ${p}`));
        await page.close();
      }
    }
    assert.deepEqual([...new Set(problems)], []);
  });
}

/** Thickness of the ring and of the gap inside it, in pixels, in the middle of the four sides. */
async function measureRing(page: Page, cdp: CDPSession, selector: string, scale: number): Promise<Array<[number, number]>> {
  const margin = 12;
  const { clip, ring } = await page.evaluate(([selector, margin]) => {
    const e = document.querySelector(selector)!;
    const box = e.getBoundingClientRect();
    const clip = { x: Math.round(box.x) - margin, y: Math.round(box.y) - margin, width: Math.round(box.width) + 2 * margin, height: Math.round(box.height) + 2 * margin };
    return { clip, ring: getComputedStyle(e).outlineColor };
  }, [selector, margin] as const);
  const scroll = await page.evaluate(() => [scrollX, scrollY] as const);
  const { data } = await cdp.send('Page.captureScreenshot', { clip: { ...clip, x: clip.x + scroll[0], y: clip.y + scroll[1], scale: 1 } });
  writeFileSync(`${PICTURES}ring${selector.replace(/\W+/g, '-')}-${scale}x.png`, Buffer.from(data, 'base64'));
  return page.evaluate(async ([data, ring]) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    canvas.drawImage(image, 0, 0);
    const [r, g, b] = tools.rgba(ring);
    const at = (x: number, y: number) => canvas.getImageData(x, y, 1, 1).data;
    const near = (p: ArrayLike<number>, q: ArrayLike<number>) => [0, 1, 2].every((i) => Math.abs(p[i]! - q[i]!) < 12);
    const [w, h] = [image.width, image.height];
    // Near a corner and not in the middle, where there could be the text.
    const lines: Array<(i: number) => [number, number]> = [(i) => [i, h >> 1], (i) => [w - 1 - i, h >> 1], (i) => [w >> 1, i], (i) => [w >> 1, h - 1 - i]];
    return lines.map((line) => {
      const pixel = (i: number) => at(...line(i));
      let i = 0;
      while (i < 60 && !near(pixel(i), [r, g, b])) i++;
      const start = i;
      while (near(pixel(i), [r, g, b])) i++;
      const end = i;
      const gap = pixel(i);
      while (i < 120 && near(pixel(i), gap)) i++;
      return [end - start, i - end] as [number, number];
    });
  }, [data, ring] as const);
}

test('the ring around the buttons has the same distance on the four sides', async () => {
  const wanted = ['#new-login', '#search-services', '.button:has(#import-service)', '#services details[open] .danger'];
  for (const theme of THEMES) {
    for (const scale of [1, 2]) {
      const { page, cdp } = await open(SCREENS[0]!, theme, COMPUTER, scale);
      await page.evaluate(installTools);
      await page.keyboard.press('Tab'); // the keyboard is in use: focus() shows the ring
      for (const selector of wanted) {
        await page.evaluate((s) => {
          const e = document.querySelector<HTMLElement>(s)!;
          e.scrollIntoView({ block: 'center' });
          (e.querySelector('input') ?? e).focus({ preventScroll: true });
        }, selector);
        const sides = await measureRing(page, cdp, selector, scale);
        for (const side of sides) assert.deepEqual(side, [2 * scale, 2 * scale], `${selector}, ${theme}, ${scale}x: ${JSON.stringify(sides)}`);
      }
      await page.close();
    }
  }
});

test('a click with the mouse leaves no ring on a button', async () => {
  const { page } = await open(SCREENS[0]!, 'light', COMPUTER);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.button:has(#import-service)')]);
  await chooser.setFiles([]);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.button:has(#import-service)')!).outlineStyle), 'none');
  await page.close();
});

test('a pressed button goes down without moving what is around it', async () => {
  const { page } = await open(SCREENS[0]!, 'light', COMPUTER);
  const where = () =>
    page.evaluate(() => {
      const box = document.querySelector('#search-services')!.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, next: document.querySelector('#logins .help')!.getBoundingClientRect().top };
    });
  await page.hover('#search-services');
  const before = await where();
  await page.mouse.down();
  const pressed = await where();
  await page.mouse.up();
  assert.deepEqual(pressed, { ...before, top: before.top + 3 });
  await page.close();
});

test('the user can choose the theme, which reaches every open page and stays', async () => {
  const { page } = await open(SCREENS[0]!, 'light', COMPUTER);
  const other = await open({ name: 'welcome', path: 'onboarding.html', sizes: [] }, 'light', COMPUTER);
  const theme = (p: Page) => p.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  await page.click('#theme [aria-label=Dark]');
  for (const p of [page, other.page]) await until('dark', async () => (await theme(p)) === 'dark');
  assert.equal(await page.getAttribute('#theme [aria-label=Dark]', 'aria-pressed'), 'true');

  // From the first moment: a white flash before the settings are read would be annoying.
  await page.addInitScript(() => {
    new MutationObserver((_, me) => {
      if (!document.body) return;
      (window as unknown as { first?: string }).first = document.documentElement.dataset.theme;
      me.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  assert.equal(await page.evaluate(() => (window as unknown as { first?: string }).first), 'dark');

  await until('switch', () => page.locator('#theme button').first().isVisible());
  await page.click('#theme [aria-label="Same as the system"]');
  await until('light', async () => (await theme(page)) === 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await until('dark again', async () => (await theme(page)) === 'dark');
  await page.close();
  await other.page.close();
});
