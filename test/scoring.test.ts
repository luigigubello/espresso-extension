import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/shared/defaults.ts';
import { DEFAULT_SERVICES } from '../src/shared/services.ts';
import { analyzeScript } from '../src/shared/heuristics.ts';
import { evaluate, type AnalysisInput } from '../src/shared/scoring.ts';
import type { PageSignals } from '../src/shared/types.ts';
import type { VisualMatch } from '../src/shared/visual.ts';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const DAY = 86_400_000;

function signals(over: Partial<PageSignals> = {}): PageSignals {
  return {
    url: 'https://example.com/',
    title: '',
    hasPasswordField: false,
    hasLoginForm: false,
    formActionHosts: [],
    resourceHosts: [],
    text: '',
    buttons: [],
    inlineScripts: [],
    externalScriptUrls: [],
    cachedScripts: [],
    hasTurnstile: false,
    ...over,
  };
}

function input(over: Partial<AnalysisInput> = {}): AnalysisInput {
  return {
    url: 'https://example.com/',
    hostname: 'example.com',
    registrableDomain: 'example.com',
    page: signals(),
    frame: null,
    officialFrame: null,
    scripts: [],
    domain: null,
    navigation: null,
    inAllowlist: false,
    visual: null,
    services: structuredClone(DEFAULT_SERVICES),
    settings: DEFAULT_SETTINGS,
    trusted: null,
    now: NOW,
    ...over,
  };
}

const microsoft = DEFAULT_SERVICES.find((s) => s.id === 'microsoft')!;

test('an ordinary page without a login form is safe', () => {
  assert.equal(evaluate(input()).level, 'safe');
});

test('typical PhaaS Microsoft lure is dangerous', () => {
  const v = evaluate(
    input({
      url: 'https://secure-docs-review.com/',
      hostname: 'secure-docs-review.com',
      registrableDomain: 'secure-docs-review.com',
      page: signals({
        hasPasswordField: true,
        hasTurnstile: true,
        title: 'Sign in to your account',
        text: 'microsoft sign in to view document',
        resourceHosts: ['aadcdn.msftauth.net'],
      }),
      domain: {
        registrableDomain: 'secure-docs-review.com',
        sharedPlatform: null,
        createdAt: NOW - 3 * DAY,
        createdAtSource: 'rdap',
        registrar: 'Example Registrar',
        rdapStatus: 'ok',
        fetchedAt: NOW,
      },
      scripts: [analyzeScript('if (navigator.webdriver) location="https://bing.com"')],
    }),
  );
  assert.equal(v.level, 'dangerous');
  const ids = v.findings.map((f) => f.id);
  assert.ok(ids.includes('domain.very-young'));
  assert.ok(ids.includes('brand.assets.microsoft'));
  assert.ok(ids.includes('js.cloaking'));
});

const looksLike = (over: Partial<VisualMatch> = {}): VisualMatch => ({ serviceId: 'microsoft', serviceName: 'Microsoft', similarity: 0.95, look: 'same', logo: false, ...over });

test('a visual match alone on an unknown login page is dangerous', () => {
  const v = evaluate(
    input({
      page: signals({ hasPasswordField: true }),
      visual: looksLike({ similarity: 0.93 }),
    }),
  );
  assert.equal(v.level, 'dangerous');
});

test('the other visual signals count less, and add up', () => {
  const run = (over: Partial<VisualMatch>, page = {}) => {
    const v = evaluate(input({ page: signals({ hasPasswordField: true, ...page }), visual: looksLike(over) }));
    return [v.level, v.findings.map((f) => f.id)];
  };
  // Many honest logins have a similar form.
  assert.deepEqual(run({ look: 'form' }), ['unknown', ['visual.form']]);
  assert.deepEqual(run({ look: null, logo: true }), ['suspicious', ['visual.logo']]);
  assert.deepEqual(run({ look: 'recoloured' }), ['suspicious', ['visual.recoloured']]);
  assert.deepEqual(run({ look: 'recoloured', logo: true }), ['dangerous', ['visual.recoloured', 'visual.logo']]);
  assert.deepEqual(run({ look: null }), ['unknown', []]);
});

test('an honest login with a "Continue with Microsoft" button gets no points for it', () => {
  const run = (page: Partial<PageSignals>) =>
    evaluate(input({ page: signals({ hasPasswordField: true, buttons: ['google', 'microsoft'], ...page }), visual: looksLike({ look: 'form' }) }));
  const honest = run({ text: 'sign in to boards google microsoft' });
  assert.deepEqual([honest.level, honest.score, honest.findings.map((f) => f.id)], ['unknown', 0, ['visual.form']]);
  // A name in a heading or in the title is still a claim.
  for (const page of [{ text: 'microsoft sign in google microsoft' }, { title: 'Microsoft', text: 'google microsoft' }]) {
    assert.ok(run(page).findings.some((f) => f.id === 'brand.text.microsoft'), JSON.stringify(page));
  }
});

test('hiding from scanners counts on a login page, and is not enough for a warning', () => {
  const scripts = [analyzeScript('if (navigator.webdriver) location = "about:blank"')];
  const run = (over: Partial<PageSignals>) => {
    const v = evaluate(input({ page: signals(over), scripts }));
    return [v.level, v.score];
  };
  assert.deepEqual(run({ hasPasswordField: true }), ['unknown', 20]);
  assert.deepEqual(run({}), ['safe', 0]);
});

test('obfuscated code counts once, only on a login page, and is not enough for a warning', () => {
  const scripts = [analyzeScript('eval(atob("YQ=="))'), analyzeScript('eval(atob("Yg=="))')];
  const run = (over: Partial<PageSignals>) => {
    const v = evaluate(input({ page: signals(over), scripts }));
    return [v.level, v.score];
  };
  assert.deepEqual(run({ hasPasswordField: true }), ['unknown', 20]);
  assert.deepEqual(run({}), ['safe', 0]);
});

test('the official Microsoft login is safe even if it loads Microsoft assets', () => {
  const v = evaluate(
    input({
      url: 'https://login.microsoftonline.com/common/oauth2',
      hostname: 'login.microsoftonline.com',
      registrableDomain: 'microsoftonline.com',
      page: signals({ hasPasswordField: true, resourceHosts: ['aadcdn.msftauth.net'], text: 'microsoft sign in' }),
      visual: looksLike({ similarity: 1 }),
    }),
  );
  assert.equal(v.level, 'safe');
});

test('forms.office.com is not treated as an official login host', () => {
  const v = evaluate(
    input({
      hostname: 'forms.office.com',
      page: signals({ hasPasswordField: true }),
      visual: looksLike({ similarity: 0.95 }),
    }),
  );
  assert.notEqual(v.level, 'safe');
});

test('false positives are reported as safe but keep their findings', () => {
  const v = evaluate(
    input({
      page: signals({ hasPasswordField: true }),
      visual: looksLike({ similarity: 0.95 }),
      trusted: { key: 'example.com', trustedAt: NOW, score: 70, findings: [] },
    }),
  );
  assert.equal(v.level, 'safe');
  assert.equal(v.falsePositive, true);
  assert.ok(v.findings.length > 0);
});

test('login on a shared platform behind a shortener is suspicious', () => {
  const v = evaluate(
    input({
      url: 'https://x1.pages.dev/',
      hostname: 'x1.pages.dev',
      page: signals({ hasLoginForm: true, hasTurnstile: true, text: 'your session has expired' }),
      domain: {
        registrableDomain: 'x1.pages.dev',
        sharedPlatform: 'pages.dev',
        createdAt: null,
        createdAtSource: null,
        registrar: null,
        rdapStatus: 'skipped',
        fetchedAt: NOW,
      },
      navigation: {
        requestId: '1',
        chain: ['https://bit.ly/abc', 'https://www.google.com/url?q=x', 'https://x1.pages.dev/'],
        cloudflare: true,
        cloudflareChallenge: false,
        server: 'cloudflare',
        updatedAt: NOW,
      },
    }),
  );
  assert.ok(v.level === 'suspicious' || v.level === 'dangerous', `${v.level} ${v.score}`);
});

test('a login on an address that imitates a brand is reported', () => {
  const ids = (over: Partial<AnalysisInput>) =>
    evaluate(input({ page: signals({ hasPasswordField: true }), ...over })).findings.map((f) => f.id);
  const id = 'domain.lookalike.microsoft';
  assert.ok(ids({ hostname: 'login.rnicrosoft.com', registrableDomain: 'rnicrosoft.com' }).includes(id));
  // The brand's own domains, popular domains and pages without a login are left alone.
  assert.ok(!ids({ hostname: 'answers.microsoft.com', registrableDomain: 'microsoft.com' }).includes(id));
  assert.ok(!ids({ hostname: 'contoso.sharepoint.com', registrableDomain: 'sharepoint.com', inAllowlist: true }).includes(id));
  assert.ok(!ids({ hostname: 'rnicrosoft.com', registrableDomain: 'rnicrosoft.com', page: signals() }).includes(id));
});

test('the suffix of a shared platform does not count as an imitation', () => {
  const github = { ...structuredClone(microsoft), id: 'gh', name: 'GitHub', legitDomains: ['github.com'], brandKeywords: ['github'] };
  const run = (hostname: string) =>
    evaluate(
      input({
        hostname,
        registrableDomain: hostname,
        page: signals({ hasPasswordField: true }),
        services: [github],
        domain: { registrableDomain: hostname, sharedPlatform: 'github.io', createdAt: null, createdAtSource: null, registrar: null, rdapStatus: 'skipped', fetchedAt: NOW },
      }),
    ).findings.some((f) => f.id === 'domain.lookalike.gh');
  assert.equal(run('someone.github.io'), false);
  assert.equal(run('github-login.github.io'), true);
});

test('the names on social login buttons do not add up', () => {
  const service = (name: string) => ({ ...structuredClone(microsoft), id: name, name, legitDomains: [`${name}.invalid`], brandKeywords: [name], assetHosts: [] });
  const run = (text: string) =>
    evaluate(input({ page: signals({ hasPasswordField: true, text }), services: ['google', 'apple', 'facebook'].map(service) }));
  const v = run('continue with google continue with apple continue with facebook');
  assert.equal(v.findings.filter((f) => f.id.startsWith('brand.text.')).length, 1);
  assert.equal(v.level, 'unknown');
  assert.ok(!run('welcome').findings.some((f) => f.id.startsWith('brand.text.')));
});

test('a site that only links to Google or Facebook does not pass for them', () => {
  const run = (title: string, text: string, hostname = 'small-shop.invalid') =>
    evaluate(input({ hostname, registrableDomain: hostname, page: signals({ hasPasswordField: true, title, text }) })).findings.map((f) => f.id).filter((id) => /^brand|lookalike/.test(id));
  assert.deepEqual(run('Sign in | Small shop', 'Continue with Google. Follow us on Facebook, Instagram, TikTok, Spotify. Win a year of Netflix'), []);
  assert.deepEqual(run('Sign in - Google Accounts', 'Use your account'), ['brand.text.google']);
  assert.deepEqual(run('Welcome', '', 'facebook-login.invalid'), ['domain.lookalike.facebook']);
  assert.deepEqual(run('Google Accounts', '', 'accounts.google.com').filter((id) => id !== 'service.legit'), []);
});

test('plain explanations contain no technical details', () => {
  const v = evaluate(
    input({
      hostname: 'x1.pages.dev',
      page: signals({ hasPasswordField: true, hasTurnstile: true, resourceHosts: ['aadcdn.msftauth.net'], text: 'microsoft view document', formActionHosts: ['collector.invalid'] }),
      scripts: [analyzeScript('if (navigator.webdriver) location = "about:blank"; fetch("https://ipapi.co/json"); debugger; debugger; debugger;')],
      visual: looksLike({ similarity: 0.95 }),
    }),
  );
  assert.ok(v.findings.length >= 8);
  for (const f of v.findings) assert.doesNotMatch(f.plain, /aadcdn|webdriver|javascript|captcha|\bbot\b|%/i, f.id);
});

test('the fame of a site does not cover a login that another site shows on it', () => {
  const page = signals({ hasPasswordField: true, text: 'microsoft' });
  const run = (over: Partial<AnalysisInput>) => evaluate(input({ hostname: 'sites.popular.invalid', registrableDomain: 'popular.invalid', inAllowlist: true, page, ...over }));
  const frame = (host: string, inAllowlist = false) => ({ host, registrableDomain: host, inAllowlist, domain: null });
  const ids = (v: ReturnType<typeof evaluate>) => v.findings.map((f) => f.id);

  assert.ok(ids(run({})).includes('domain.popular'));
  const v = run({ frame: frame('rnicrosoft.invalid') });
  assert.equal(v.frameHost, 'rnicrosoft.invalid');
  assert.ok(!ids(v).includes('domain.popular'));
  assert.ok(ids(v).includes('page.login-frame') && ids(v).includes('domain.lookalike.microsoft'));
  assert.equal(v.level, 'suspicious');
  // Two popular sites, such as a shop with the login of its provider, are fine.
  assert.notEqual(run({ frame: frame('provider.invalid', true) }).level, 'suspicious');
});

test('the younger of page and frame counts', () => {
  const info = (domain: string, days: number) => ({ registrableDomain: domain, sharedPlatform: null, createdAt: NOW - days * DAY, createdAtSource: 'rdap' as const, registrar: null, rdapStatus: 'ok' as const, fetchedAt: NOW });
  const v = evaluate(
    input({
      page: signals({ hasPasswordField: true }),
      domain: info('example.com', 3000),
      frame: { host: 'new.invalid', registrableDomain: 'new.invalid', inAllowlist: false, domain: info('new.invalid', 2) },
    }),
  );
  assert.match(v.findings.find((f) => f.id === 'domain.very-young')!.message, /new\.invalid/);
});

test('a login page that writes to a Telegram bot is suspicious, a contact form is not', () => {
  const scripts = [analyzeScript('fetch("https://api.telegram.org/bot" + key + "/sendMessage")')];
  const run = (over: Partial<PageSignals>) => {
    const v = evaluate(input({ page: signals(over), scripts }));
    return [v.level, v.score];
  };
  assert.deepEqual(run({ hasPasswordField: true }), ['suspicious', 40]);
  assert.deepEqual(run({ text: 'write to us' }), ['safe', 0]);
});

test('services with a keyword or a host in common do not add up', () => {
  const twin = { ...structuredClone(microsoft), id: 'twin', name: 'Twin' };
  const page = signals({ hasPasswordField: true, title: 'Microsoft', resourceHosts: ['aadcdn.msauth.net'] });
  const site = { hostname: 'microsoft-login.invalid', registrableDomain: 'microsoft-login.invalid', page };
  assert.equal(evaluate(input({ ...site, services: [microsoft, twin] })).score, evaluate(input({ ...site, services: [microsoft] })).score);
});

test('a short name counts in the title, not anywhere in the text', () => {
  const services = [{ ...structuredClone(microsoft), id: 'tea', name: 'Tea', brandKeywords: ['tea'], assetHosts: [] }];
  const mentions = (title: string, text: string) =>
    evaluate(input({ services, page: signals({ hasPasswordField: true, title, text }) })).findings.some((x) => x.id === 'brand.text.tea');
  assert.equal(mentions('Tea login', ''), true);
  assert.equal(mentions('Login', 'have a cup of tea'), false);
});

test('the login of a router gets no points for its address, a copy of a service does', () => {
  const at = (hostname: string, title: string) =>
    evaluate(input({ url: `http://${hostname}/`, hostname, registrableDomain: null, page: signals({ title, hasPasswordField: true, hasLoginForm: true }), scripts: [{ ...analyzeScript(''), obfuscated: true }] }));
  const router = at('192.168.1.1', 'Router login');
  assert.equal(router.level, 'unknown');
  assert.ok(!router.findings.some((f) => f.id === 'domain.ip'));
  assert.ok(at('203.0.113.7', 'Router login').findings.some((f) => f.id === 'domain.ip'));
  // A false Wi-Fi network shows its pages on a local address.
  const fake = at('192.168.1.1', 'Sign in to your Microsoft account');
  assert.ok(fake.findings.some((f) => f.id === 'domain.ip'));
  assert.equal(fake.level, 'dangerous');
});
