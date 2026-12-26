import { send } from '../shared/messages.ts';
import {
  editServices,
  editTrustedSites,
  getServices,
  getSettings,
  getTrustedSites,
  saveSettings,
  stopTrusting,
} from '../shared/storage.ts';
import { readTrustedSites } from '../shared/trust.ts';
import type { ProtectedService, Settings, VisualReference } from '../shared/types.ts';
import { initCalibration } from './calibrate.ts';
import { $, el } from './common.ts';
import { renderModeChoice } from './mode.ts';
import { download, runPages } from './pages.ts';
import { initView } from './view.ts';

const BOOL_KEYS = [
  'disableListUpdates',
  'rdap',
  'certificateTransparency',
  'fetchExternalScripts',
  'visualMatching',
  'autoEnrollReferences',
] as const satisfies ReadonlyArray<keyof Settings>;
const NUM_KEYS = ['visualThreshold', 'suspiciousScore', 'dangerousScore'] as const satisfies ReadonlyArray<keyof Settings>;

function showMode(localOnly: boolean): void {
  ($('enhanced-options') as HTMLFieldSetElement).disabled = localOnly;
  ($('update-lists') as HTMLButtonElement).disabled = localOnly;
}

async function loadSettings(): Promise<void> {
  showMode(await renderModeChoice($('mode'), showMode));
  const s = await getSettings();
  for (const k of BOOL_KEYS) ($(k) as HTMLInputElement).checked = s[k];
  for (const k of NUM_KEYS) ($(k) as HTMLInputElement).value = String(s[k]);
  ($('listsBaseUrl') as HTMLInputElement).value = s.listsBaseUrl;
}

async function storeSettings(): Promise<void> {
  const patch: Partial<Settings> = {};
  for (const k of BOOL_KEYS) patch[k] = ($(k) as HTMLInputElement).checked;
  for (const k of NUM_KEYS) {
    const v = Number(($(k) as HTMLInputElement).value);
    if (Number.isFinite(v)) patch[k] = v;
  }
  const url = ($('listsBaseUrl') as HTMLInputElement).value.trim();
  if (url.startsWith('https://')) patch.listsBaseUrl = url;
  await saveSettings(patch);
  $('settings-status').textContent = 'Saved.';
}

/** True while a service has changes that were not saved. */
let editing = false;

function serviceCard(svc: ProtectedService): HTMLElement {
  const name = el('input');
  name.type = 'text';
  name.maxLength = 60;
  name.value = svc.name;
  const domains = el('textarea');
  domains.value = svc.legitDomains.join('\n');
  const keywords = el('input');
  keywords.type = 'text';
  keywords.value = svc.brandKeywords.join(', ');
  for (const input of [name, domains, keywords]) input.addEventListener('input', () => (editing = true));

  const edit = (change: (s: ProtectedService) => void) =>
    editServices((all) => {
      const current = all.find((s) => s.id === svc.id);
      if (current) change(current);
    });

  const refs = el('table');
  for (const r of svc.references) {
    const del = el('button', { className: 'secondary', textContent: 'Delete' });
    del.addEventListener('click', async () => {
      await edit((s) => (s.references = s.references.filter((x) => x.id !== r.id)));
      await renderServices();
    });
    refs.append(
      el(
        'tr',
        {},
        el('td', {}, el('code', { textContent: r.sourceUrl })),
        el('td', { className: 'muted', textContent: `${new Date(r.capturedAt).toLocaleString()} · ${r.viewport.width < 600 ? 'phone layout' : 'computer layout'}${r.passwordStep ? ', password page' : ''}, ${Math.round(r.viewport.width)}×${Math.round(r.viewport.height)}` }),
        el('td', {}, del),
      ),
    );
  }

  const save = el('button', { textContent: 'Save' });
  save.addEventListener('click', async () => {
    await edit((s) => {
      s.name = name.value.trim() || s.name;
      s.legitDomains = domains.value.split('\n').map((d) => d.trim().toLowerCase()).filter(Boolean);
      s.brandKeywords = keywords.value.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
    });
    await renderServices();
  });
  const row = el('div', { className: 'row' }, save);
  if (!svc.builtin) row.append(removeButton(svc));

  return el(
    'div',
    { className: 'card editor' },
    el(
      'div',
      {},
      el('h3', { textContent: svc.name }),
      el('span', { className: 'muted', textContent: `${svc.references.length} reference(s) saved on this device${svc.builtin ? ', plus the built-in ones for desktop and phone' : ''}` }),
    ),
    svc.builtin ? '' : el('label', { textContent: 'Name' }),
    svc.builtin ? '' : name,
    el('label', { textContent: 'Legitimate login hosts (one per line)' }),
    domains,
    el('label', { textContent: 'Brand keywords (comma separated)' }),
    keywords,
    svc.references.length ? refs : el('p', { className: 'muted', textContent: 'Nothing saved on this device yet. Visit the official login page, or save it from the popup.' }),
    row,
  );
}

/** The simple view: what is protected and what is still missing. */
function simpleCard(svc: ProtectedService): HTMLElement {
  const has = (match: (r: VisualReference) => boolean) => svc.references.some(match);
  const known: Array<[string, boolean]> = [
    ['computer', svc.builtin || has((r) => !r.passwordStep && r.viewport.width >= 600)],
    ['phone', svc.builtin || has((r) => !r.passwordStep && r.viewport.width < 600)],
    ['password page', has((r) => !!r.passwordStep)],
  ];
  const card = el(
    'div',
    { className: 'card service' },
    el('div', {}, el('strong', { textContent: svc.name }), el('div', { className: 'muted', textContent: svc.legitDomains.slice(0, 3).join(', ') + (svc.legitDomains.length > 3 ? '…' : '') })),
    el('div', { className: 'chips' }, ...known.filter(([, ok]) => ok).map(([label]) => el('span', { className: 'chip', textContent: `✓ ${label}` }))),
  );
  if (!svc.builtin) card.append(removeButton(svc));
  return card;
}

function removeButton(svc: ProtectedService): HTMLElement {
  const remove = el('button', { className: 'secondary', textContent: 'Remove' });
  remove.addEventListener('click', async () => {
    if (!confirm(`Stop protecting ${svc.name}?`)) return;
    await editServices((all) => void all.splice(0, all.length, ...all.filter((s) => s.id !== svc.id)));
    await renderServices();
  });
  return remove;
}

async function renderServices(): Promise<void> {
  const services = await getServices();
  editing = false;
  $('services').replaceChildren(...services.map(document.body.classList.contains('advanced') ? serviceCard : simpleCard));
}

/** Opens each login page twice, as wide as a computer and as a phone, to learn how it looks. */
async function learnLogins(): Promise<void> {
  const box = $('new-urls') as HTMLTextAreaElement;
  const failed = await runPages({
    box,
    button: $('learn') as HTMLButtonElement,
    log: $('learn-log'),
    request: (url, phone) => ({ type: 'learn-login', url, phone }),
    describe: (done) => `saved as ${done[0]!.response.message}, ${done.map((d) => d.layout).join(' and ')} layout`,
  });
  box.value = failed.join('\n'); // ready to try again
  if (!editing) await renderServices();
}

async function renderTrustedSites(): Promise<void> {
  const list = await getTrustedSites();
  const box = $('false-positives');
  if (!list.length) {
    box.replaceChildren(el('p', { className: 'muted', textContent: 'None.' }));
    return;
  }
  const table = el('table');
  for (const site of list) {
    const del = el('button', { className: 'secondary', textContent: 'Remove' });
    del.addEventListener('click', async () => {
      await stopTrusting(site.key);
      await renderTrustedSites();
    });
    const reasons = site.findings.filter((f) => f.weight > 0);
    const cell = el('td', {}, el('code', { textContent: site.key }));
    if (site.trustedAt) cell.append(el('div', { className: 'muted', textContent: `Since ${new Date(site.trustedAt).toLocaleDateString()}` }));
    if (reasons.length) {
      cell.append(
        el('div', { className: 'muted simple-only', textContent: `Espresso had noticed: ${reasons[0]!.plain}` }),
        el('div', { className: 'muted advanced-only', textContent: `Score ${site.score}: ${reasons.map((f) => `${f.id} +${f.weight}`).join(', ')}` }),
      );
    }
    table.append(el('tr', {}, cell, el('td', {}, del)));
  }
  box.replaceChildren(table);
}

async function exportData(): Promise<void> {
  const data = {
    format: 'espresso-backup/1',
    settings: await getSettings(),
    services: await getServices(),
    falsePositives: await getTrustedSites(),
  };
  download('espresso-backup.json', data);
}

async function importData(file: File): Promise<void> {
  const data = JSON.parse(await file.text());
  if (data?.format !== 'espresso-backup/1') throw new Error('Not an Espresso backup file.');
  if (Array.isArray(data.services)) {
    const imported = data.services;
    await editServices((all) => void all.splice(0, all.length, ...imported));
  }
  if (data.settings && typeof data.settings === 'object') {
    const settings = { ...data.settings };
    if (typeof settings.listsBaseUrl !== 'string' || !settings.listsBaseUrl.startsWith('https://')) delete settings.listsBaseUrl;
    await saveSettings(settings);
  }
  if (Array.isArray(data.falsePositives)) {
    await editTrustedSites(() => readTrustedSites(data.falsePositives));
  }
}

async function main(): Promise<void> {
  await Promise.all([loadSettings(), renderTrustedSites()]);
  await initView($('view'), () => renderServices());
  initCalibration();
  $('save-settings').addEventListener('click', () => storeSettings().catch((e) => ($('settings-status').textContent = String(e))));
  $('update-lists').addEventListener('click', async () => {
    $('settings-status').textContent = 'Updating…';
    const res = await send({ type: 'update-lists' });
    $('settings-status').textContent = res.ok ? (res.message ?? 'Done.') : `Error: ${res.error}`;
  });
  $('learn').addEventListener('click', () => {
    learnLogins().catch((e) => $('learn-log').replaceChildren(el('li', { textContent: `Error: ${e instanceof Error ? e.message : String(e)}` })));
  });
  // The popup opens this page with the address of the current tab.
  const proposed = new URLSearchParams(location.hash.slice(1)).get('login');
  if (proposed) {
    ($('new-urls') as HTMLTextAreaElement).value = proposed;
    $('add').scrollIntoView();
  }
  // A login page visited in another tab may have added a reference.
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.services && !editing) renderServices();
    if (changes.falsePositives) renderTrustedSites();
  });
  $('export').addEventListener('click', () => exportData());
  $('import').addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      await importData(file);
      $('backup-status').textContent = 'Imported.';
      await Promise.all([loadSettings(), renderServices(), renderTrustedSites()]);
    } catch (err) {
      $('backup-status').textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
}

main();
