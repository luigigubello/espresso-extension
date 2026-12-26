import type { PageSignals, Sample, Verdict } from './types.ts';

/** Messages sent to the background worker. */
export type Request =
  | { type: 'page-signals'; signals: PageSignals }
  | { type: 'get-verdict'; tabId: number }
  | { type: 'reanalyze'; tabId: number }
  /** Sent by a frame that shows a login, or no longer does. */
  | { type: 'frame-login' }
  | { type: 'open-false-positive'; hostname: string; trusted: boolean }
  /** `tabId` is the tab with the false alarm, to remember its reasons. */
  | { type: 'confirm-false-positive'; hostname: string; frameHost: string | null; tabId: number }
  /** From a frame: the user went to a password field that is being guarded. */
  | { type: 'password-attempt' }
  /** From the page: the user wants to type the password anyway. */
  | { type: 'allow-password' }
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
export type TabMessage =
  // To the page.
  | { type: 'verdict'; verdict: Verdict }
  | { type: 'collect' }
  | { type: 'visible-frames'; frames: Array<FrameField | null> }
  | { type: 'locate'; frames: FrameField[] }
  | { type: 'located' }
  | { type: 'password-attempt' }
  // To a frame.
  | { type: 'frame-signals' }
  | { type: 'locate-in-frame' }
  | { type: 'guard-passwords'; on: boolean }
  | { type: 'password-allowed' };

/** Answer to 'frame-signals'. */
export interface FrameReport {
  signals: PageSignals;
  /** "null" for sandboxed frames. */
  origin: string;
  field: FrameField | null;
}

/** Answer to 'locate-in-frame': the login field of a frame, in CSS pixels. */
export interface FrameField {
  x: number;
  y: number;
  width: number;
  height: number;
  passwordStep: boolean;
  covered: boolean;
  /** The frame that the position refers to, or null if it already refers to the page. */
  frame: { width: number; height: number; url: string } | null;
}

/** Answer to 'locate', one for each login field on screen: position relative to the visible area, in CSS pixels. */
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
  /** Index in the frames of the request, or null for a field of the page itself. */
  frame: number | null;
}

export function send(req: Request): Promise<Response> {
  return chrome.runtime.sendMessage(req) as Promise<Response>;
}
