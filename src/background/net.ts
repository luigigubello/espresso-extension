import { getSettings } from '../shared/storage.ts';

export class LocalOnlyError extends Error {
  constructor() {
    super('Local only mode: the extension does not use the network.');
  }
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
  }
}

/**
 * fetch() with a timeout, no cookies and no referrer.
 *
 * Every request of the extension must go through here: this check is what
 * makes "local only" mode true, whatever the callers do.
 *
 * The body is read by `read`, inside the timeout: a hostile server can answer
 * at once and then never finish sending the body.
 */
export async function fetchWithTimeout<T>(
  url: string,
  read: (res: Response) => Promise<T>,
  timeoutMs = 8000,
  init: RequestInit = {},
): Promise<T> {
  if ((await getSettings()).localOnly) throw new LocalOnlyError();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      ...init,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new HttpError(res.status, url);
    return await read(res);
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // stops the download if `read` did not need all of it
  }
}

/** Reads at most `maxBytes` of the body and drops the rest without downloading it. */
export async function readText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let left = maxBytes;
  while (left > 0) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value.subarray(0, left), { stream: true });
    left -= value.length;
  }
  reader.cancel().catch(() => {});
  return text;
}

export async function fetchJson<T>(url: string, timeoutMs?: number): Promise<T> {
  const headers = { accept: 'application/rdap+json, application/json' };
  return fetchWithTimeout(url, async (res) => JSON.parse(await readText(res, 20_000_000)) as T, timeoutMs, { headers });
}

export async function fetchText(url: string, timeoutMs?: number, maxBytes = 5_000_000): Promise<string> {
  return fetchWithTimeout(url, (res) => readText(res, maxBytes), timeoutMs);
}
