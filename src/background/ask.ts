// Questions to the content scripts of a tab. No import of the lists here, so that
// screenshot.ts can be loaded by the unit tests.

import type { FrameField, TabMessage } from '../shared/messages.ts';

/** A frame belongs to the site, which must not be able to stop the analysis by keeping it busy. */
const FRAME_TIMEOUT = 1500;

export async function askFrame<T>(tabId: number, frameId: number, message: TabMessage): Promise<T | null> {
  const answer = chrome.tabs.sendMessage(tabId, message, { frameId }).catch(() => null) as Promise<T | null | undefined>;
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), FRAME_TIMEOUT));
  return (await Promise.race([answer, timeout])) ?? null;
}

/** Position of the login field of each frame, for the frames that have one on screen. */
export async function frameFields(tabId: number, frameIds: readonly number[]): Promise<Array<{ frameId: number; field: FrameField }>> {
  const fields = await Promise.all(frameIds.map(async (frameId) => ({ frameId, field: await askFrame<FrameField>(tabId, frameId, { type: 'locate-in-frame' }) })));
  return fields.filter((f): f is { frameId: number; field: FrameField } => !!f.field);
}
