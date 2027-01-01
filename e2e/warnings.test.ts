// The banner, the question before a password, and the sites that the user trusts.

import assert from 'node:assert/strict';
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

test('the page cannot change the banner from the element that contains it', async () => {
  const page = await openKit('around.test');
  const blank = await context.newPage();
  /** The colour on screen near the corner of the banner, and where its button is. */
  const look = async () => {
    await page.bringToFront();
    const picture = (await page.screenshot()).toString('base64');
    const colour = await blank.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      canvas.drawImage(image, 0, 0);
      return [...canvas.getImageData(5, 5, 1, 1).data];
    }, picture);
    const { x, y } = await bannerButton(page, 'Leave this page');
    return { colour, x: Math.round(x), y: Math.round(y), onTop: await onTop(page, 'Leave this page') };
  };
  const normal = await look();
  assert.deepEqual(normal.colour, [0xb3, 0x26, 0x1e, 255]);
  const changed = [];
  for (const style of [
    'filter: hue-rotate(100deg)', 'opacity: 0.01', 'transform: translateY(-100vh)', 'scale: 0.05', 'clip-path: inset(300px 0 0 0)',
    'mix-blend-mode: difference', 'mask: linear-gradient(transparent, transparent)', 'zoom: 0.1', 'visibility: hidden', 'contain: strict; height: 0',
  ]) {
    await page.evaluate((css) => document.documentElement.setAttribute('style', css), style);
    const now = await look();
    if (JSON.stringify(now) !== JSON.stringify(normal)) changed.push([style, now]);
  }
  assert.deepEqual(changed, []);
  await blank.close();
  await page.close();
});

test('on a phone the banner leaves most of the page visible', async () => {
  const page = await openKit('phone.test');
  for (const [width, height, most] of [[390, 780, 1 / 3], [360, 640, 0.4], [780, 390, 0.5]] as const) {
    await page.setViewportSize({ width, height });
    const covered = await page.evaluate(() => {
      let y = 0;
      while (y < innerHeight && document.elementFromPoint(innerWidth / 2, y)?.localName === 'espresso-warning') y++;
      return y / innerHeight;
    });
    assert.ok(covered > 0 && covered <= most, `${Math.round(covered * 100)}% covered at ${width}x${height}`);
    const rows = await Promise.all(['Leave this page', 'Dismiss', 'False alarm?'].map((label) => bannerButton(page, label)));
    assert.ok(Math.max(...rows.map((b) => b.y)) - Math.min(...rows.map((b) => b.y)) < 10, `buttons on more than one line at ${width}x${height}`);
  }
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
  // The banner comes back under the question, which keeps the focus.
  await page.evaluate(() => document.querySelector('espresso-warning')!.remove());
  await until('banner back', () => hasBanner(page));
  assert.equal(await onTop(page, 'Dismiss'), 'espresso-question');
  assert.equal(await page.evaluate(() => document.activeElement?.localName), 'espresso-question');
  // Also when the page removes both.
  await page.evaluate(() => document.querySelectorAll('espresso-question, espresso-warning').forEach((e) => e.remove()));
  await until('both back', async () => (await hasBanner(page)) && (await asked(page)));
  assert.equal(await onTop(page, 'Dismiss'), 'espresso-question');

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
  assert.ok(site.findings.some((f) => f.id === 'js.cloaking'), JSON.stringify(site));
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

test('the name of a service counts in a heading, not in the button to log in with it', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { localOnly: true } }));
  const login = (extra: string) => `<!doctype html><title>Boards</title><h1>Log in to Boards</h1>${extra}
    <form><input type="email"><input type="password"><button>Log in</button></form>
    <button><svg width="16" height="16"></svg> Microsoft</button>
    <div role="button"><span>Continue with</span> <span>Microsoft</span></div>
    <a href="/sso">Log in with Microsoft</a>`;
  const pages = {
    honest: '',
    heading: '<h2>Microsoft</h2>',
    // Neither a button that nobody sees nor one as large as the page can hide the heading.
    hidden: '<h2>Microsoft</h2><button style="display: none">Microsoft</button>',
    large: `<div role="button"><h2>Microsoft</h2><p>${'Your documents are waiting for you. '.repeat(4)}</p></div>`,
    link: '<a href="/about">Microsoft</a>',
  };
  const page = await context.newPage();
  for (const [name, extra] of Object.entries(pages)) {
    files.set(`/sso-${name}.html`, login(extra));
    const url = `http://${name}.test:${portOf()}/sso-${name}.html`;
    await page.goto(url);
    const named = (await verdictFor(url)).findings.some((f) => f.id === 'brand.text.microsoft');
    assert.equal(named, name !== 'honest', name);
  }
  await page.close();
});
