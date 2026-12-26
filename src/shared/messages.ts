import type { PageSignals, Sample, Verdict } from './types.ts';

/** Messages sent to the background worker. */
export type Request =
  | { type: 'page-signals'; signals: PageSignals }
  | { type: 'get-verdict'; tabId: number }
  | { type: 'reanalyze'; tabId: number }
  | { type: 'open-false-positive'; hostname: string; trusted: boolean }
  | { type: 'confirm-false-positive'; hostname: string }
  | {
      type: 'save-reference';
      tabId: number;
      serviceId: string | null;
      serviceName: string;
      legitDomains: string[];
    }
  /** Opens the page, as wide as a phone or a computer, and saves how its login looks. */
  | { type: 'learn-login'; url: string; phone: boolean }
  /** Opens the page and measures it, without saving anything. */
  | { type: 'measure-login'; url: string; phone: boolean }
  | { type: 'update-lists' };

export type Response =
  | { ok: true; verdict?: Verdict | null; message?: string; sample?: Sample }
  | { ok: false; error: string };

/** Messages sent from the background worker to a content script. */
export type TabMessage = { type: 'verdict'; verdict: Verdict } | { type: 'collect' } | { type: 'locate' } | { type: 'located' };

/** Answer to 'locate': the login field, relative to the visible area, in CSS pixels. */
export interface FieldLocation {
  x: number;
  y: number;
  width: number;
  height: number;
  viewport: { width: number; height: number };
  /** The page asks only for the password here (second step of a two-step login). */
  passwordStep: boolean;
  /** Something else is in front of the field, e.g. a cookie notice. */
  covered: boolean;
}

export function send(req: Request): Promise<Response> {
  return chrome.runtime.sendMessage(req) as Promise<Response>;
}
