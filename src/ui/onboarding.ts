import { t } from '../shared/i18n.ts';
import { $ } from './common.ts';
import { renderModeChoice } from './mode.ts';

async function refresh(): Promise<void> {
  const ok = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  $('status').textContent = ok ? t('accessGranted') : '';
  ($('grant') as HTMLButtonElement).disabled = ok;
}

$('grant').addEventListener('click', async () => {
  // Must be called directly from the click handler (user gesture).
  const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
  await refresh();
  if (!granted) $('status').textContent = t('accessDenied');
});

renderModeChoice($('mode'), () => {});
refresh();
