import { hostnameOf, matchesAny } from '../shared/hostname.ts';
import { t } from '../shared/i18n.ts';
import { send } from '../shared/messages.ts';
import { trustKey } from '../shared/frames.ts';
import { getServices, stopTrusting } from '../shared/storage.ts';
import type { Verdict } from '../shared/types.ts';
import { $, el, initPage, renderAdvice, renderVerdict } from './common.ts';
import { renderModeChoice } from './mode.ts';
import { initView } from './view.ts';

async function main(): Promise<void> {
  await initPage();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = tab?.id;
  const verdictBox = $('verdict');
  let advanced = false;
  let current: Verdict | null | undefined;
  if (tabId === undefined) {
    verdictBox.textContent = t('noActiveTab');
    return;
  }
  // The content script runs only on websites: elsewhere there is nothing to analyse or save.
  const website = /^https?:/.test(tab?.url ?? '');

  const refresh = async () => {
    const res = await send({ type: 'get-verdict', tabId });
    const verdict = (current = res.ok ? res.verdict : null);
    $('untrust').hidden = !verdict?.falsePositive;
    const nothing = !website && !verdict;
    $('reanalyze').hidden = $('save-ref').hidden = nothing;
    if (!nothing) (advanced ? renderVerdict : renderAdvice)(verdictBox, verdict);
    else verdictBox.replaceChildren(el('span', { className: 'muted', textContent: t('notWebsite') }));
    const bad = verdict?.level === 'suspicious' || verdict?.level === 'dangerous';
    $('save-warning').hidden = !bad;
    // "unknown" is a login that is neither protected already nor suspicious.
    $('protect').hidden = verdict?.level !== 'unknown';
  };
  // Before the first refresh, or a verdict that arrives in the meantime is lost.
  chrome.storage.onChanged.addListener((changes) => {
    if (changes[`verdict:${tabId}`]) refresh();
  });
  const reanalyze = async () => {
    await send({ type: 'reanalyze', tabId });
  };
  await initView($('view'), (value) => {
    advanced = value;
    refresh();
  });
  await refresh();

  // The findings were written before the user chose another language.
  if (current && current.texts.lang !== t('lang')) reanalyze();
  $('reanalyze').addEventListener('click', reanalyze);
  $('untrust').addEventListener('click', async () => {
    if (!current) return;
    await stopTrusting(trustKey(current.hostname, current.frameHost));
    await reanalyze();
  });
  await renderModeChoice($('mode'), reanalyze, { compact: true });
  $('options').addEventListener('click', () => chrome.runtime.openOptionsPage());

  // --- Save reference ---------------------------------------------------------
  const select = $('service') as HTMLSelectElement;
  const services = await getServices();
  for (const s of services) select.append(el('option', { textContent: t('serviceSaved', s.name, s.references.length) }));
  [...select.options].forEach((o, i) => (o.value = services[i]!.id));
  const newOpt = el('option', { textContent: t('newService') });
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
  for (const id of ['learn', 'protect']) {
    $(id).addEventListener('click', async () => {
      await chrome.tabs.create({ url: chrome.runtime.getURL(`ui/options.html#${new URLSearchParams({ login: tab?.url ?? '' })}`) });
      window.close();
    });
  }

  $('save').addEventListener('click', async () => {
    const status = $('save-status');
    status.textContent = t('capturing');
    const res = await send({
      type: 'save-reference',
      tabId,
      serviceId: select.value || null,
      serviceName: ($('service-name') as HTMLInputElement).value,
      legitDomains: domains.value.split('\n'),
    });
    status.textContent = res.ok ? (res.message ?? t('saved')) : t('errorWith', res.error);
    if (res.ok) await reanalyze();
  });
}

main().catch((e) => {
  document.body.append(String(e));
});
