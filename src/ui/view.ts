// The two views of the popup and of the settings: a simple one, and an advanced
// one with scores, thresholds and calibration. Elements with the classes
// "simple-only" and "advanced-only" follow the class of <body>.

import { t } from '../shared/i18n.ts';
import { getSettings, saveSettings } from '../shared/storage.ts';
import { el } from './common.ts';

/** Renders the switch into `container` and calls `onChange` now and at every change. */
export async function initView(container: HTMLElement, onChange: (advanced: boolean) => void): Promise<void> {
  const box = el('input');
  box.type = 'checkbox';
  box.id = 'advanced-view';
  const apply = () => {
    document.body.classList.toggle('advanced', box.checked);
    onChange(box.checked);
  };
  box.checked = (await getSettings()).advancedView;
  box.addEventListener('change', async () => {
    await saveSettings({ advancedView: box.checked });
    apply();
  });
  container.replaceChildren(el('label', { className: 'inline' }, box, t('advancedView')));
  apply();
}
