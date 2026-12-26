// Loaded before the unit tests: the only browser API that pure code uses is the
// one for the texts, answered here in English.

import { readFileSync } from 'node:fs';

const messages = JSON.parse(readFileSync(new URL('../static/_locales/en/messages.json', import.meta.url), 'utf8')) as Record<string, { message: string }>;

Object.assign(globalThis, {
  chrome: {
    i18n: { getMessage: (key: string, values: string[] = []) => (messages[key]?.message ?? '').replace(/\$(\d)/g, (_, n) => values[n - 1] ?? '') },
  },
});
