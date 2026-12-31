// The window drawn in the settings to add a login page: name, address, "Add".
// The page then opens in a real window, where the user approves it (learn.ts).

import { errorText, t } from '../shared/i18n.ts';
import { getSettings, saveSettings } from '../shared/storage.ts';
import { $ } from './common.ts';
import { layouts, openPage, outcome } from './pages.ts';

const input = (id: string) => $(id) as HTMLInputElement;
const dialog = () => $('login-window') as HTMLDialogElement;

/** True while a page is open: one at a time. */
let busy = false;

/** Also in the settings below the window, which the user may have closed. */
function showStatus(text: string): void {
  $('login-status').textContent = $('learn-status').textContent = text;
}

function showStep(step: 'how' | 'form'): void {
  $('login-title').textContent = t(step === 'how' ? 'howItWorks' : 'addNewLogin');
  $('login-how').hidden = step !== 'how';
  $('login-form').hidden = step !== 'form';
  if (step === 'how') $('login-how-done').focus();
  else input(input('login-name').value ? 'login-url' : 'login-name').focus();
}

/** The first time it explains how it works, then it goes straight to the form. */
export async function openLoginWindow(name = '', url = ''): Promise<void> {
  if (dialog().open) return;
  if (!busy) {
    input('login-name').value = name;
    input('login-url').value = url;
    showStatus('');
  }
  const { knowsHowToAdd } = await getSettings();
  dialog().showModal();
  showStep(knowsHowToAdd ? 'form' : 'how');
}

async function add(): Promise<void> {
  if (busy) return;
  const name = input('login-name').value.trim();
  if (!name) return showStatus(t('errNoName'));
  const button = $('login-add') as HTMLButtonElement;
  busy = button.disabled = true;
  showStatus(t('waitingApproval'));
  try {
    const { done, error } = await openPage(input('login-url').value, (url, layouts) => ({ type: 'learn-login', url, name, layouts }));
    showStatus(outcome(done, error, (d) => t('savedAs', d[0]!.name ?? '', layouts(d))));
    if (!error) dialog().close();
  } catch (e) {
    showStatus(errorText(e));
  } finally {
    busy = button.disabled = false;
  }
}

export function initLoginWindow(): void {
  $('login-how').prepend($('how').cloneNode(true)); // the same explanation as in the settings
  $('login-how').firstElementChild!.removeAttribute('id');
  $('new-login').addEventListener('click', () => openLoginWindow());
  $('login-help').addEventListener('click', () => showStep('how'));
  $('login-how-done').addEventListener('click', async () => {
    showStep('form');
    await saveSettings({ knowsHowToAdd: true });
  });
  $('login-close').addEventListener('click', () => dialog().close());
  $('login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    add();
  });
}
