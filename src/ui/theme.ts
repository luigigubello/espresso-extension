// Light or dark: as the system, or as the user chose in the settings.

import { t, type MessageKey } from '../shared/i18n.ts';
import { getSettings, saveSettings } from '../shared/storage.ts';
import { paintTheme, THEMES } from '../shared/theme.ts';
import type { Settings, Theme } from '../shared/types.ts';
import { el, icon } from './common.ts';

const CHOICES = {
  system: ['themeSystem', 'M2 3h12v8H2zM5.5 13.5h5M8 11v2.5'],
  light: ['themeLight', 'M8 5.3a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4M8 1.5v1.2M8 13.3v1.2M1.5 8h1.2M13.3 8h1.2M3.4 3.4l.8.8M11.8 11.8l.8.8M3.4 12.6l.8-.8M11.8 4.2l.8-.8'],
  dark: ['themeDark', 'M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1z'],
} as const satisfies Record<Theme, [MessageKey, string]>;

/** Follows the settings and the system as long as the page is open. */
export async function followTheme(): Promise<void> {
  let theme: unknown;
  const apply = (chosen: unknown) => {
    theme = chosen;
    paintTheme(theme);
    try {
      localStorage.setItem('theme', String(theme));
    } catch {
      // See theme-first.ts.
    }
  };
  chrome.storage.onChanged.addListener(({ settings }) => {
    if (settings) apply((settings.newValue as Partial<Settings> | undefined)?.theme ?? 'system');
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => paintTheme(theme));
  apply((await getSettings()).theme);
}

export async function initThemeSwitch(container: HTMLElement): Promise<void> {
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', t('theme'));
  const buttons = THEMES.map((theme) => {
    const [label, path] = CHOICES[theme];
    const button = el('button', { title: t(label) }, icon(path));
    button.setAttribute('aria-label', t(label));
    button.addEventListener('click', () => saveSettings({ theme }));
    return button;
  });
  const press = async () => {
    const { theme } = await getSettings();
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(THEMES[i] === theme)));
  };
  chrome.storage.onChanged.addListener(({ settings }) => void (settings && press()));
  await press();
  container.replaceChildren(...buttons);
}
