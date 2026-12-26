// The small IT | EN switch in the header of the welcome page and of the settings.

import { LANGUAGES, t } from '../shared/i18n.ts';
import { saveSettings } from '../shared/storage.ts';
import { el } from './common.ts';

export function initLanguage(container: HTMLElement): void {
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', t('language'));
  container.replaceChildren(
    ...LANGUAGES.map((language) => {
      const button = el('button', { textContent: language.toUpperCase() });
      button.setAttribute('aria-pressed', String(language === t('lang')));
      // initPage() reloads every open page of the extension.
      button.addEventListener('click', () => saveSettings({ language }));
      return button;
    }),
  );
}
