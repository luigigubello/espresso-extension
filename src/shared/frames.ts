// Login forms inside an iframe. The address bar shows the page, but the
// credentials go to the frame, so a verdict has to consider both. Pure.

import type { PageSignals } from './types.ts';

/** The page as the user sees it: one document, whatever it is made of. */
export function mergeSignals(page: PageSignals, frames: ReadonlyArray<{ host: string; signals: PageSignals }>): PageSignals {
  const all = [page, ...frames.map((f) => f.signals)];
  const union = <T>(pick: (s: PageSignals) => T[]) => [...new Set(all.flatMap(pick))];
  return {
    url: page.url,
    title: page.title,
    hasPasswordField: all.some((s) => s.hasPasswordField),
    hasLoginForm: all.some((s) => s.hasLoginForm),
    // A frame that submits to its own host is not sending data elsewhere.
    formActionHosts: [...new Set([...page.formActionHosts, ...frames.flatMap((f) => f.signals.formActionHosts.filter((h) => h !== f.host))])],
    resourceHosts: union((s) => s.resourceHosts),
    text: all.map((s) => s.text).join(' '),
    buttons: all.flatMap((s) => s.buttons),
    inlineScripts: all.flatMap((s) => s.inlineScripts),
    // A few from each document, or the scripts of one would hide those of another.
    externalScriptUrls: union((s) => s.externalScriptUrls.slice(0, 6)),
    cachedScripts: all.flatMap((s) => s.cachedScripts),
    hasTurnstile: all.some((s) => s.hasTurnstile),
  };
}

/**
 * Entry of the false positive list. With a login from another site, the pair is
 * trusted: neither every page of the host (it may be sites.google.com) nor that
 * login form wherever it appears.
 */
export function trustKey(host: string, frameHost: string | null): string {
  return frameHost ? `${host} > ${frameHost}` : host;
}
