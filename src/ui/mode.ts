// The choice between enhanced and local only mode, shared by the welcome page,
// the popup and the settings. It is saved as soon as the user picks it.

import { t } from '../shared/i18n.ts';
import { send } from '../shared/messages.ts';
import { getSettings, saveSettings } from '../shared/storage.ts';
import { el } from './common.ts';

const MODES = [
  {
    localOnly: false,
    title: 'modeEnhanced',
    text: 'modeEnhancedText',
  },
  {
    localOnly: true,
    title: 'modeLocal',
    text: 'modeLocalText',
  },
] as const;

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
      const body = el('span', {}, el('strong', { textContent: t(mode.title) }));
      if (!compact) body.append(el('span', { className: 'mode-text', textContent: t(mode.text) }));
      return el('label', { className: compact ? 'inline' : 'inline mode' }, radio, body);
    }),
  );
  return current;
}
