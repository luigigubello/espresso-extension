import { send } from '../shared/messages.ts';
import {
  getFalsePositives,
  getServices,
  getSettings,
  removeFalsePositive,
  editServices,
  saveSettings,
} from '../shared/storage.ts';
import { parseLoginUrl } from '../shared/services.ts';
import type { ProtectedService, Settings } from '../shared/types.ts';
import { $, el } from './common.ts';
import { renderModeChoice } from './mode.ts';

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
  if (!svc.builtin) {
    const remove = el('button', { className: 'danger', textContent: 'Remove service' });
    remove.addEventListener('click', async () => {
      if (!confirm(`Remove ${svc.name} and its references?`)) return;
      await editServices((all) => void all.splice(0, all.length, ...all.filter((s) => s.id !== svc.id)));
      await renderServices();
    });
    row.append(remove);
  }

  return el(
    'div',
    { className: 'card' },
    el('strong', { textContent: svc.name }),
    el('span', { className: 'muted', textContent: ` · ${svc.references.length} reference(s) saved on this device${svc.builtin ? ', plus the built-in ones for desktop and phone' : ''}` }),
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

async function renderServices(): Promise<void> {
  const services = await getServices();
  editing = false;
  $('services').replaceChildren(...services.map((s) => serviceCard(s)));
}

/** Opens each login page twice, as wide as a computer and as a phone, to learn how it looks. */
async function learnLogins(): Promise<void> {
  const box = $('new-urls') as HTMLTextAreaElement;
  const button = $('learn') as HTMLButtonElement;
  const lines = [...new Set(box.value.split('\n').map((l) => l.trim()).filter(Boolean))];
  const { os } = await chrome.runtime.getPlatformInfo();
  // On a phone there is only one layout to see. The windows are opened one at a time.
  const layouts = os === 'android' ? [{ phone: true, label: 'phone' }] : [{ phone: false, label: 'computer' }, { phone: true, label: 'phone' }];

  const failed: string[] = [];
  const rows = lines.map((line) => el('li', {}, el('code', { textContent: line }), ' ', el('span', { className: 'muted', textContent: 'waiting' })));
  $('learn-log').replaceChildren(...rows);
  button.disabled = true;
  try {
    for (const [i, line] of lines.entries()) {
      const status = rows[i]!.lastElementChild!;
      const url = parseLoginUrl(line);
      const saved: string[] = [];
      let name = '';
      let error = url ? '' : 'This is not a web address.';
      for (const { phone, label } of url ? layouts : []) {
        status.textContent = `opening the ${label} layout…`;
        const res = await send({ type: 'learn-login', url: url!, phone });
        if (!res.ok) {
          error = res.error;
          break;
        }
        name = res.message ?? '';
        saved.push(label);
      }
      const done = `✓ saved as ${name}, ${saved.join(' and ')} layout`;
      status.textContent = !error ? done : saved.length ? `${done} only: ${error}` : `✗ ${error}`;
      if (error) failed.push(line);
    }
  } finally {
    button.disabled = false;
    box.value = failed.join('\n'); // ready to try again
    if (!editing) await renderServices();
  }
}

async function renderFalsePositives(): Promise<void> {
  const list = await getFalsePositives();
  const box = $('false-positives');
  if (!list.length) {
    box.replaceChildren(el('p', { className: 'muted', textContent: 'None.' }));
    return;
  }
  const table = el('table');
  for (const host of list) {
    const del = el('button', { className: 'secondary', textContent: 'Remove' });
    del.addEventListener('click', async () => {
      await removeFalsePositive(host);
      await renderFalsePositives();
    });
    table.append(el('tr', {}, el('td', {}, el('code', { textContent: host })), el('td', {}, del)));
  }
  box.replaceChildren(table);
}

async function exportData(): Promise<void> {
  const data = {
    format: 'espresso-backup/1',
    settings: await getSettings(),
    services: await getServices(),
    falsePositives: await getFalsePositives(),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = el('a');
  a.href = url;
  a.download = 'espresso-backup.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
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
    await chrome.storage.local.set({ falsePositives: data.falsePositives.filter((h: unknown) => typeof h === 'string') });
  }
}

async function main(): Promise<void> {
  await Promise.all([loadSettings(), renderServices(), renderFalsePositives()]);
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
  });
  $('export').addEventListener('click', () => exportData());
  $('import').addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      await importData(file);
      $('backup-status').textContent = 'Imported.';
      await Promise.all([loadSettings(), renderServices(), renderFalsePositives()]);
    } catch (err) {
      $('backup-status').textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
}

main();
