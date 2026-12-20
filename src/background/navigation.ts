// Observes main-frame requests (non-blocking webRequest, allowed in MV3 on
// both Chrome and Firefox) to record redirect chains and CDN headers.

import { getNavigation, setNavigation } from '../shared/storage.ts';
import type { NavigationInfo } from '../shared/types.ts';

const filter: chrome.webRequest.RequestFilter = { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] };

// Serialise writes per tab: webRequest events arrive faster than storage resolves.
const queues = new Map<number, Promise<unknown>>();
function update(tabId: number, fn: (nav: NavigationInfo | null) => NavigationInfo | null): void {
  const prev = queues.get(tabId) ?? Promise.resolve();
  const next = prev
    .then(async () => {
      const nav = fn(await getNavigation(tabId));
      if (nav) await setNavigation(tabId, nav);
    })
    .catch(() => {});
  queues.set(tabId, next);
}

export function headerValue(headers: chrome.webRequest.HttpHeader[] | undefined, name: string): string | null {
  return headers?.find((h) => h.name.toLowerCase() === name)?.value ?? null;
}

export function registerNavigationListeners(): void {
  chrome.webRequest.onBeforeRequest.addListener((d) => {
    if (d.tabId < 0) return undefined;
    update(d.tabId, (nav) =>
      nav && nav.requestId === d.requestId
        ? nav
        : { requestId: d.requestId, chain: [d.url], cloudflare: false, cloudflareChallenge: false, server: null, updatedAt: Date.now() },
    );
    return undefined; // observe only, never block
  }, filter);

  chrome.webRequest.onBeforeRedirect.addListener((d) => {
    if (d.tabId < 0) return;
    update(d.tabId, (nav) => {
      if (!nav || nav.requestId !== d.requestId) return nav;
      return { ...nav, chain: [...nav.chain, d.redirectUrl].slice(-20), updatedAt: Date.now() };
    });
  }, filter);

  chrome.webRequest.onHeadersReceived.addListener(
    (d) => {
      if (d.tabId < 0) return undefined;
      const server = headerValue(d.responseHeaders, 'server');
      const cloudflare = /cloudflare/i.test(server ?? '') || !!headerValue(d.responseHeaders, 'cf-ray');
      const cloudflareChallenge = headerValue(d.responseHeaders, 'cf-mitigated') === 'challenge';
      update(d.tabId, (nav) => {
        if (!nav || nav.requestId !== d.requestId) return nav;
        return { ...nav, server, cloudflare, cloudflareChallenge, updatedAt: Date.now() };
      });
      return undefined;
    },
    filter,
    ['responseHeaders'],
  );
}
