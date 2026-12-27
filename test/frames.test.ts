import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeSignals, trustKey } from '../src/shared/frames.ts';
import type { PageSignals } from '../src/shared/types.ts';

const signals = (over: Partial<PageSignals>): PageSignals => ({
  url: 'https://page.invalid/',
  title: 'Page',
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
});

test('the page keeps its address and gets the login of its frames', () => {
  const merged = mergeSignals(signals({ text: 'news', externalScriptUrls: Array.from({ length: 20 }, (_, i) => `https://page.invalid/${i}.js`) }), [
    {
      host: 'login.invalid',
      signals: signals({
        url: 'https://login.invalid/',
        title: 'Login',
        hasPasswordField: true,
        hasLoginForm: true,
        text: 'sign in',
        formActionHosts: ['login.invalid', 'collector.invalid'],
        externalScriptUrls: ['https://login.invalid/kit.js'],
      }),
    },
  ]);
  assert.equal(merged.url, 'https://page.invalid/');
  assert.equal(merged.title, 'Page');
  assert.ok(merged.hasPasswordField && merged.hasLoginForm);
  assert.equal(merged.text, 'news sign in');
  assert.deepEqual(merged.formActionHosts, ['collector.invalid']);
  assert.ok(merged.externalScriptUrls.includes('https://login.invalid/kit.js'), 'many scripts of the page must not hide those of the frame');
});

test('trust for a page with a login from another site is limited to the pair', () => {
  assert.equal(trustKey('a.invalid', null), 'a.invalid');
  assert.notEqual(trustKey('a.invalid', 'b.invalid'), 'a.invalid');
});
