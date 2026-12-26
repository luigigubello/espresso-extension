import { hostnameOf, matchesAny } from '../shared/hostname.ts';
import { send } from '../shared/messages.ts';
import { getServices } from '../shared/storage.ts';
import { $, el, renderVerdict } from './common.ts';
import { renderModeChoice } from './mode.ts';

async function main(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab?.id;
  const verdictBox = $('verdict');
  if (tabId === undefined) {
    verdictBox.textContent = 'No active tab.';
    return;
  }

  const refresh = async () => {
    const res = await send({ type: 'get-verdict', tabId });
    const verdict = res.ok ? res.verdict : null;
    renderVerdict(verdictBox, verdict);
    $('save-warning').hidden = verdict?.level !== 'suspicious' && verdict?.level !== 'dangerous';
  };
  await refresh();
  chrome.storage.onChanged.addListener((changes) => {
    if (changes[`verdict:${tabId}`]) refresh();
  });

  const reanalyze = async () => {
    await send({ type: 'reanalyze', tabId });
  };
  $('reanalyze').addEventListener('click', reanalyze);
  await renderModeChoice($('mode'), reanalyze, { compact: true });
  $('options').addEventListener('click', () => chrome.runtime.openOptionsPage());

  // --- Save reference ---------------------------------------------------------
  const select = $('service') as HTMLSelectElement;
  const services = await getServices();
  for (const s of services) select.append(el('option', { textContent: `${s.name} (${s.references.length} saved)` }));
  [...select.options].forEach((o, i) => (o.value = services[i]!.id));
  const newOpt = el('option', { textContent: 'New service…' });
  newOpt.value = '';
  select.append(newOpt);

  const host = hostnameOf(tab?.url ?? '') ?? '';
  const domains = $('domains') as HTMLTextAreaElement;
  const sync = () => {
    const svc = services.find((s) => s.id === select.value);
    $('new-service').hidden = !!svc;
    // This site is proposed only for a new service: adding it to an existing one
    // means trusting it with that login, so the user has to type it.
    domains.value = (svc?.legitDomains ?? [host]).join('\n');
  };
  select.addEventListener('change', sync);
  select.value = services.find((s) => matchesAny(host, s.legitDomains))?.id ?? '';
  sync();

  ($('learn') as HTMLButtonElement).disabled = !host;
  $('learn').addEventListener('click', async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`ui/options.html#${new URLSearchParams({ login: tab?.url ?? '' })}`) });
    window.close();
  });

  $('save').addEventListener('click', async () => {
    const status = $('save-status');
    status.textContent = 'Capturing…';
    const res = await send({
      type: 'save-reference',
      tabId,
      serviceId: select.value || null,
      serviceName: ($('service-name') as HTMLInputElement).value,
      legitDomains: domains.value.split('\n'),
    });
    status.textContent = res.ok ? (res.message ?? 'Saved.') : `Error: ${res.error}`;
    if (res.ok) await reanalyze();
  });
}

main().catch((e) => {
  document.body.append(String(e));
});
