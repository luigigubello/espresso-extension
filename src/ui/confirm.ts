import { send } from '../shared/messages.ts';
import { $ } from './common.ts';

const params = new URLSearchParams(location.search);
const host = (params.get('host') ?? '').toLowerCase();
const tabId = Number(params.get('tab'));
$('host').textContent = host || '(missing)';

$('confirm').addEventListener('click', async () => {
  if (!/^[a-z0-9.-]+$/.test(host)) {
    $('status').textContent = 'Invalid hostname.';
    return;
  }
  const res = await send({ type: 'confirm-false-positive', hostname: host });
  $('status').textContent = res.ok ? (res.message ?? 'Done.') : `Error: ${res.error}`;
  if (res.ok && Number.isInteger(tabId)) {
    await send({ type: 'reanalyze', tabId });
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    window.close();
  }
});

$('cancel').addEventListener('click', () => window.close());
