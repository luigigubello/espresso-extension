// The window to search the services that ship with the extension, those of the
// community included, and turn them on or off. Nothing is asked to a server.

import { SERVICES } from '../shared/builtin-services.ts';
import { t } from '../shared/i18n.ts';
import { findServices } from '../shared/services.ts';
import { getServices, protectBuiltin } from '../shared/storage.ts';
import type { ProtectedService } from '../shared/types.ts';
import { $, binButton, el } from './common.ts';

/** More than these are too many to read: the user can write more letters. */
const MAX_RESULTS = 50;
/** Addresses always visible for a service that is on. */
const SHOWN = 3;

function addresses(hosts: readonly string[], on: boolean, query: string): HTMLElement[] {
  const all = hosts.map((d) => el('code', { textContent: d }));
  // Every address of one that is off: adding the service makes them official.
  if (!on || all.length <= SHOWN + 1) return all;
  const button = el('button', { className: 'link more' });
  const show = (open: boolean) => {
    for (const code of all.slice(SHOWN)) code.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? t('fewerAddresses') : t('moreAddresses', all.length - SHOWN);
  };
  button.addEventListener('click', () => show(button.getAttribute('aria-expanded') === 'false'));
  show(!!query && hosts.slice(SHOWN).some((d) => d.includes(query))); // the address that the user is looking for
  return [...all, button];
}

function row(service: ProtectedService, on: boolean, query: string): HTMLElement {
  const button = on ? binButton(`${t('remove')} ${service.name}`) : el('button', { className: 'secondary', textContent: t('add') });
  button.addEventListener('click', async () => {
    if (on && !confirm(t('stopProtectingBuiltin', service.name))) return;
    await protectBuiltin(service.id, !on);
    await render();
  });
  const initial = el('span', { className: 'initial', textContent: [...service.name][0]!.toUpperCase() });
  initial.setAttribute('aria-hidden', 'true');
  const name = el('div', { className: 'name' }, el('strong', { textContent: service.name }));
  if (SERVICES[service.id]!.community) name.append(el('span', { className: 'chip missing', textContent: t('community') }));
  return el('li', {}, initial, el('div', {}, name, ...addresses(service.legitDomains, on, query)), button);
}

let latest = 0;
async function render(): Promise<void> {
  const turn = ++latest;
  const on = new Set((await getServices()).filter((s) => s.builtin).map((s) => s.id));
  if (turn !== latest) return; // the user has written something else
  const query = ($('search') as HTMLInputElement).value.trim().toLowerCase();
  const found = findServices(query).slice(0, MAX_RESULTS);
  $('search-results').replaceChildren(...(found.length ? found.map((s) => row(s, on.has(s.id), query)) : [el('li', { className: 'muted', textContent: t('nothingFound') })]));
}

export function initSearch(): void {
  const dialog = $('search-window') as HTMLDialogElement;
  $('search-services').addEventListener('click', async () => {
    ($('search') as HTMLInputElement).value = '';
    await render();
    dialog.showModal();
    $('search').focus();
  });
  $('search').addEventListener('input', render);
  $('search-close').addEventListener('click', () => dialog.close());
}
