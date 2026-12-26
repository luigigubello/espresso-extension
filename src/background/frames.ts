// Finds the login forms inside the frames of a tab. Each frame has its own
// content script, which reports itself when it shows a login.

import { hostnameOf, isIpAddress } from '../shared/hostname.ts';
import type { FrameReport } from '../shared/messages.ts';
import { getLoginFrameIds } from '../shared/storage.ts';
import type { PageSignals } from '../shared/types.ts';
import { askFrame } from './ask.ts';
import { suffixInfo } from './lists.ts';

export interface LoginFrame {
  frameId: number;
  /** Host of the page for frames without an address of their own (srcdoc, sandboxed). */
  host: string;
  signals: PageSignals;
  /** The frame belongs to another site than the page. */
  foreign: boolean;
}

/** The frames that show a login now, those with a password first. */
export async function loginFrames(tabId: number, pageHost: string): Promise<LoginFrame[]> {
  const ids = await getLoginFrameIds(tabId);
  const reports = await Promise.all(ids.map(async (frameId) => ({ frameId, report: await askFrame<FrameReport>(tabId, frameId, { type: 'frame-signals' }) })));
  const present = reports.filter((r): r is { frameId: number; report: FrameReport } => !!r.report);
  if (!present.length) return [];

  // Many honest sites keep a hidden login frame.
  const fields = present.map((p) => p.report.field);
  const visible = (await askFrame<boolean[]>(tabId, 0, { type: 'visible-frames', frames: fields })) ?? [];
  const frames = await Promise.all(
    present
      .filter((_, i) => visible[i] !== false)
      .map(async ({ frameId, report }) => {
        const host = hostnameOf(report.origin) ?? pageHost;
        return { frameId, host, signals: report.signals, foreign: !(await sameSite(host, pageHost)) };
      }),
  );
  return frames.sort((a, b) => Number(b.signals.hasPasswordField) - Number(a.signals.hasPasswordField));
}

async function sameSite(a: string, b: string): Promise<boolean> {
  if (a === b) return true;
  if (isIpAddress(a) || isIpAddress(b)) return false;
  const [x, y] = await Promise.all([suffixInfo(a), suffixInfo(b)]);
  return !!x.registrableDomain && x.registrableDomain === y.registrableDomain;
}
