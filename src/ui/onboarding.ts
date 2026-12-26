import { $ } from './common.ts';
import { renderModeChoice } from './mode.ts';

async function refresh(): Promise<void> {
  const ok = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  $('status').textContent = ok ? 'Access granted. When you have chosen the mode, you can close this tab.' : '';
  ($('grant') as HTMLButtonElement).disabled = ok;
}

$('grant').addEventListener('click', async () => {
  // Must be called directly from the click handler (user gesture).
  const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
  $('status').textContent = granted ? 'Access granted. You can close this tab.' : 'Access was not granted: Espresso cannot check pages.';
  await refresh();
});

renderModeChoice($('mode'), () => {});
refresh();
