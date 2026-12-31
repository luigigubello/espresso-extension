// Opens login pages in both layouts. Shared by "Add new login", which opens one,
// and by the calibration, which opens a list and shows what happened next to each.

import { t } from '../shared/i18n.ts';
import type { Layout, LayoutResult, Request } from '../shared/messages.ts';
import { send } from '../shared/messages.ts';
import { parseLoginUrl } from '../shared/services.ts';
import { el } from './common.ts';

type Success = Extract<LayoutResult, { ok: true }>;

export interface PageRun {
  box: HTMLTextAreaElement;
  button: HTMLButtonElement;
  log: HTMLElement;
  /** Shown while a page is open. */
  progress: string;
  request: (url: string, layouts: Layout[]) => Request;
  /** Text to show for the layouts that worked. */
  describe: (done: Success[]) => string;
}

/** Opens a page and waits for the end. It may work for one layout and fail for the next. */
export async function openPage(address: string, request: PageRun['request']): Promise<{ done: Success[]; error: string }> {
  const url = parseLoginUrl(address);
  if (!url) return { done: [], error: t('notAnAddress') };
  const { os } = await chrome.runtime.getPlatformInfo();
  // On a phone there is only one layout to see.
  let response = await send(request(url, os === 'android' ? ['phone'] : ['computer', 'phone']));
  const task = response.ok && response.task;
  while (task && response.ok && !response.layouts) response = await send({ type: 'opened-result', task });
  if (!response.ok) return { done: [], error: response.error };
  const done: Success[] = [];
  let error = '';
  for (const r of response.layouts ?? []) r.ok ? done.push(r) : (error = r.error);
  return { done, error };
}

/** What happened, in one line. */
export function outcome(done: Success[], error: string, describe: PageRun['describe']): string {
  const text = done.length ? `✓ ${describe(done)}` : '';
  return !error ? text : text ? t('onlyPartly', text, error) : `✗ ${error}`;
}

export async function runPages({ box, button, log, progress, request, describe }: PageRun): Promise<void> {
  const lines = [...new Set(box.value.split('\n').map((l) => l.trim()).filter(Boolean))];
  const rows = lines.map((line) => el('li', {}, el('code', { textContent: line }), ' ', el('span', { className: 'muted', textContent: t('waiting') })));
  log.replaceChildren(...rows);
  button.disabled = true;
  try {
    for (const [i, line] of lines.entries()) {
      const status = rows[i]!.lastElementChild!;
      status.textContent = progress;
      const { done, error } = await openPage(line, request);
      status.textContent = outcome(done, error, describe);
    }
  } finally {
    button.disabled = false;
  }
}

/** "computer and phone" */
export function layouts(done: ReadonlyArray<{ layout: Layout }>): string {
  const [first = '', second] = done.map((d) => t(d.layout));
  return second ? t('and', first, second) : first;
}

export function download(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = el('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
