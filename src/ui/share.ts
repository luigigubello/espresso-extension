// A service in a file: to give it to someone else, or to propose it to the project
// (CONTRIBUTING.md).

import { SERVICES } from '../shared/builtin-services.ts';
import { errorText, t } from '../shared/i18n.ts';
import { send } from '../shared/messages.ts';
import { isNewerFormat, serviceProblems, toServiceFile, type ServiceFile } from '../shared/service-file.ts';
import { builtinReferences } from '../shared/services.ts';
import type { ProtectedService } from '../shared/types.ts';
import { $, el } from './common.ts';
import { download } from './pages.ts';

export function exportButton(svc: ProtectedService): HTMLElement {
  const button = el('button', { className: 'secondary', textContent: t('exportService') });
  button.addEventListener('click', () => {
    const builtin = svc.builtin ? SERVICES[svc.id] : undefined;
    const file = toServiceFile(svc, builtin && { ...builtin, references: builtinReferences(svc) });
    const problems = serviceProblems(file);
    if (problems.length) {
      console.warn(problems.join('\n'));
      alert(t('errExport'));
      return;
    }
    const slug = svc.name.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    download(`${builtin ? svc.id : slug || 'service'}.json`, file);
  });
  return button;
}

/** The user sees which addresses become official before anything is saved. */
export function initImport(): void {
  const dialog = $('import-window') as HTMLDialogElement;
  let file: ServiceFile | null = null;
  $('import-service').addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const text = await input.files?.[0]?.text().catch(() => '');
    input.value = ''; // the same file can be chosen again
    if (text === undefined) return;
    $('learn-status').textContent = $('import-status').textContent = '';
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      // Not even JSON: serviceProblems() says so.
    }
    if (serviceProblems(data).length) return void ($('learn-status').textContent = t(isNewerFormat(data) ? 'errServiceNewer' : 'errServiceFile'));
    file = data as ServiceFile;
    $('import-title').textContent = t('importTitle', file.name);
    $('import-hosts').replaceChildren(...file.legitDomains.map((d) => el('li', {}, el('code', { textContent: d }))));
    dialog.showModal();
    $('import-close').focus();
  });
  $('import-close').addEventListener('click', () => dialog.close());
  $('import-add').addEventListener('click', async () => {
    if (!file) return;
    const res = await send({ type: 'import-service', file }).catch((e) => ({ ok: false as const, error: errorText(e) }));
    if (!res.ok) return void ($('import-status').textContent = res.error);
    $('learn-status').textContent = t('importDone', file.name);
    dialog.close();
  });
}
