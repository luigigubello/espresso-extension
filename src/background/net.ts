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
 */
export async function fetchWithTimeout(url: string, timeoutMs = 8000, init: RequestInit = {}): Promise<Response> {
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
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson<T>(url: string, timeoutMs?: number): Promise<T> {
  const res = await fetchWithTimeout(url, timeoutMs, { headers: { accept: 'application/rdap+json, application/json' } });
  return (await res.json()) as T;
}

export async function fetchText(url: string, timeoutMs?: number, maxBytes = 5_000_000): Promise<string> {
  const res = await fetchWithTimeout(url, timeoutMs);
  const len = Number(res.headers.get('content-length') ?? '0');
  if (len > maxBytes) throw new Error(`Response too large: ${len} bytes`);
  const text = await res.text();
  return text.length > maxBytes ? text.slice(0, maxBytes) : text;
}
