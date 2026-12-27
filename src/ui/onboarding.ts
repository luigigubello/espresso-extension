import { t } from '../shared/i18n.ts';
import { $, initPage } from './common.ts';
import { initLanguage } from './language.ts';
import { renderModeChoice } from './mode.ts';

async function refresh(): Promise<void> {
  const ok = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  $('status').textContent = ok ? t('accessGranted') : '';
  // Chromium grants it at install, Firefox does not: a disabled button looked broken.
  $('access').hidden = ok;
}

$('grant').addEventListener('click', async () => {
  // Must be called directly from the click handler (user gesture).
  const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
  await refresh();
  if (!granted) $('status').textContent = t('accessDenied');
});

async function main(): Promise<void> {
  await initPage();
  initLanguage($('language'));
  await Promise.all([renderModeChoice($('mode'), () => {}), refresh()]);
}

main();
