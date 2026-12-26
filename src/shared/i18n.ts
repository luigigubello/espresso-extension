// Every text that the user sees comes from static/_locales. The browser picks the
// language, English if there is no translation, unless the user chose one.
//
// The browser only gives texts in its own language, so those of a chosen one are
// read from the files: call loadLanguage() before the first t(). Content scripts
// cannot read the files (a page that can detect the extension could avoid it), and
// find their texts in the verdict.

import type english from '../../static/_locales/en/messages.json';
import { getSettings } from './storage.ts';

export type MessageKey = keyof typeof english;

/** The folders in static/_locales. */
export const LANGUAGES = ['it', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

const WARNING_KEYS = [
  'lang',
  'bannerDangerous',
  'bannerSuspicious',
  'leavePage',
  'dismiss',
  'falseAlarm',
  'questionTitle',
  'questionText',
  'typeAnyway',
] as const satisfies MessageKey[];
export type WarningTexts = Record<(typeof WARNING_KEYS)[number], string>;

/** Null to follow the browser. */
let chosen: { language: Language; messages: Record<string, { message: string }> } | null = null;

/** Follows the settings. The background calls it for every message, because it may have just started. */
export async function loadLanguage(): Promise<void> {
  const { language } = await getSettings();
  if (!language || !LANGUAGES.includes(language)) chosen = null;
  else if (chosen?.language !== language) {
    const file = await fetch(chrome.runtime.getURL(`_locales/${language}/messages.json`));
    chosen = { language, messages: await file.json() };
  }
}

/** `values` take the place of $1, $2… */
export function t(key: MessageKey, ...values: Array<string | number>): string {
  if (!chosen) return chrome.i18n.getMessage(key, values.map(String));
  return chosen.messages[key]!.message.replace(/\$([$\d])/g, (_, n) => (n === '$' ? '$' : String(values[n - 1] ?? '')));
}

/** For dates. Undefined means as the browser does. */
export function dateLocale(): string | undefined {
  return chosen?.language;
}

/** What the content script writes on the page. */
export function warningTexts(): WarningTexts {
  return Object.fromEntries(WARNING_KEYS.map((key) => [key, t(key)])) as WarningTexts;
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
