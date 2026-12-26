// Every text that the user sees comes from static/_locales. The browser picks the
// language, English if there is no translation.

import type english from '../../static/_locales/en/messages.json';

export type MessageKey = keyof typeof english;

/** `values` take the place of $1, $2… */
export function t(key: MessageKey, ...values: Array<string | number>): string {
  return chrome.i18n.getMessage(key, values.map(String));
}

export function days(n: number): string {
  return t(n === 1 ? 'day' : 'days', n);
}

export function months(n: number): string {
  return t(n === 1 ? 'month' : 'months', n);
}

export function errorText(e: unknown): string {
  return t('errorWith', e instanceof Error ? e.message : String(e));
}
