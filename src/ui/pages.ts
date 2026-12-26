// Opens a list of login pages one after the other, in both layouts, and shows
// what happened next to each. Shared by "Open and learn" and by the calibration.

import { t } from '../shared/i18n.ts';
import type { Request, Response } from '../shared/messages.ts';
import { send } from '../shared/messages.ts';
import { parseLoginUrl } from '../shared/services.ts';
import { el } from './common.ts';

type Success = Extract<Response, { ok: true }>;

export interface PageRun {
  box: HTMLTextAreaElement;
  button: HTMLButtonElement;
  log: HTMLElement;
  request: (url: string, phone: boolean) => Request;
  /** Text to show, given the answers for the layouts that worked. `layout` is already translated. */
  describe: (done: Array<{ layout: string; response: Success }>) => string;
}

/** Returns the lines that failed. */
export async function runPages({ box, button, log, request, describe }: PageRun): Promise<string[]> {
  const lines = [...new Set(box.value.split('\n').map((l) => l.trim()).filter(Boolean))];
  const { os } = await chrome.runtime.getPlatformInfo();
  // On a phone there is only one layout to see.
  const layouts = os === 'android' ? (['phone'] as const) : (['computer', 'phone'] as const);

  const failed: string[] = [];
  const rows = lines.map((line) => el('li', {}, el('code', { textContent: line }), ' ', el('span', { className: 'muted', textContent: t('waiting') })));
  log.replaceChildren(...rows);
  button.disabled = true;
  try {
    for (const [i, line] of lines.entries()) {
      const status = rows[i]!.lastElementChild!;
      const url = parseLoginUrl(line);
      const done: Array<{ layout: string; response: Success }> = [];
      let error = url ? '' : t('notAnAddress');
      for (const layout of url ? layouts : []) {
        status.textContent = t('openingLayout', t(layout));
        const response = await send(request(url!, layout === 'phone'));
        if (!response.ok) {
          error = response.error;
          break;
        }
        done.push({ layout: t(layout), response });
      }
      const text = done.length ? `✓ ${describe(done)}` : '';
      status.textContent = !error ? text : text ? t('onlyPartly', text, error) : `✗ ${error}`;
      if (error) failed.push(line);
    }
  } finally {
    button.disabled = false;
  }
  return failed;
}

/** "computer and phone" */
export function layouts(done: ReadonlyArray<{ layout: string }>): string {
  const [first = '', second] = done.map((d) => d.layout);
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
