import { t } from '../shared/i18n.ts';
import { send } from '../shared/messages.ts';
import { $, initPage } from './common.ts';

const params = new URLSearchParams(location.search);
const host = (params.get('host') ?? '').toLowerCase();
const tabId = Number(params.get('tab'));
const frameHost = (params.get('frame') ?? '').toLowerCase() || null;

async function main(): Promise<void> {
  await initPage();
  $('host').textContent = host || t('missing');
  $('frame').hidden = !frameHost;
  $('frame-host').textContent = frameHost;
}

$('confirm').addEventListener('click', async () => {
  if (![host, frameHost ?? host].every((h) => /^[a-z0-9.-]+$/.test(h))) {
    $('status').textContent = t('invalidHost');
    return;
  }
  const res = await send({ type: 'confirm-false-positive', hostname: host, frameHost, tabId });
  $('status').textContent = res.ok ? (res.message ?? t('done')) : t('errorWith', res.error);
  if (res.ok && Number.isInteger(tabId)) {
    await send({ type: 'reanalyze', tabId });
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    window.close();
  }
});

$('cancel').addEventListener('click', () => window.close());

main();
