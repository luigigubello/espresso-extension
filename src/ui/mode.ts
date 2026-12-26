// The choice between enhanced and local only mode, shared by the welcome page,
// the popup and the settings. It is saved as soon as the user picks it.

import { send } from '../shared/messages.ts';
import { getSettings, saveSettings } from '../shared/storage.ts';
import { el } from './common.ts';

const MODES = [
  {
    localOnly: false,
    title: 'Enhanced',
    text:
      'Stronger against new sites. For unknown login pages, the domain name (never the full address or the content) is looked up on public registries to know how old it is, and the scripts of the page are downloaded again to inspect them. Lists of popular and phishing sites are downloaded once a day.',
  },
  {
    localOnly: true,
    title: 'Local only',
    text:
      'Everything happens in your browser and the extension makes no network requests. It still compares pages with the logins you saved and checks address, text and code, but it does not know how old a site is or whether it was already reported.',
  },
];

let groups = 0;

/** Renders the choice into `container` and returns the current mode. */
export async function renderModeChoice(
  container: HTMLElement,
  onChange: (localOnly: boolean) => void,
  { compact = false } = {},
): Promise<boolean> {
  const current = (await getSettings()).localOnly;
  const name = `mode-${groups++}`;
  container.replaceChildren(
    ...MODES.map((mode) => {
      const radio = el('input');
      radio.type = 'radio';
      radio.name = name;
      radio.value = mode.localOnly ? 'local' : 'enhanced';
      radio.checked = mode.localOnly === current;
      radio.addEventListener('change', async () => {
        await saveSettings({ localOnly: mode.localOnly });
        // Lists may be missing or old after a period in local only mode.
        if (!mode.localOnly) send({ type: 'update-lists' }).catch(() => {});
        onChange(mode.localOnly);
      });
      const body = el('span', {}, el('strong', { textContent: mode.title }));
      if (!compact) body.append(el('span', { className: 'mode-text', textContent: mode.text }));
      return el('label', { className: compact ? 'inline' : 'inline mode' }, radio, body);
    }),
  );
  return current;
}
