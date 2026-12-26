// Takes a screenshot and turns the area around the login field into a
// fingerprint. The image itself is discarded right away.
// Only the visible area of the *active* tab can be captured, so callers must
// make sure the tab is active (otherwise we would look at another page).

import builtinReferences from '../../data/builtin-references.json' with { type: 'json' };
import { AREA, decode, encode, fingerprint, IMAGE_H, IMAGE_W, similarity } from '../shared/fingerprint.ts';
import type { FieldLocation, FrameField, TabMessage } from '../shared/messages.ts';
import type { VisualMatch } from '../shared/scoring.ts';
import type { ProtectedService, VisualReference } from '../shared/types.ts';
import { frameFields } from './ask.ts';

let lastCapture = 0;

export interface CaptureResult {
  print: Int8Array;
  viewport: { width: number; height: number };
  passwordStep: boolean;
  /** The frame that contains the field, or null for the page itself. */
  frameId: number | null;
}

/**
 * Where the login fields of the page and of these frames are now. The page
 * hides our banner, if any, until it gets 'located'.
 */
async function askLocations(tabId: number, frameIds: readonly number[]): Promise<Array<FieldLocation & { frameId: number | null }>> {
  const frames = await frameFields(tabId, frameIds);
  const message: TabMessage = { type: 'locate', frames: frames.map((f): FrameField => f.field) };
  const found = ((await chrome.tabs.sendMessage(tabId, message, { frameId: 0 })) ?? []) as FieldLocation[];
  return found.map((l) => ({ ...l, frameId: l.frame === null ? null : frames[l.frame]!.frameId }));
}

function showBannerAgain(tabId: number): void {
  chrome.tabs.sendMessage(tabId, { type: 'located' } satisfies TabMessage, { frameId: 0 }).catch(() => {});
}

/** Like captureLogins(), without the screenshot. */
export async function locateLogins(tabId: number, frameIds: readonly number[]): Promise<FieldLocation[]> {
  const locations = await askLocations(tabId, frameIds).catch(() => []);
  showBannerAgain(tabId);
  return locations;
}

/** One result for each login field on screen, all from the same screenshot. */
export async function captureLogins(tabId: number, frameIds: readonly number[]): Promise<CaptureResult[]> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || tab.windowId === undefined) return [];

  // Chrome allows ~2 captures per second.
  const wait = lastCapture + 600 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCapture = Date.now();

  let dataUrl: string;
  let locations: Awaited<ReturnType<typeof askLocations>>;
  try {
    locations = await askLocations(tabId, frameIds);
    if (!locations.length) return [];
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch {
    return []; // e.g. missing permission, or the user switched tab
  } finally {
    showBannerAgain(tabId);
  }
  // Re-check: the user may have switched tab while we waited.
  const after = await chrome.tabs.get(tabId);
  if (!after.active) return [];

  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const results = locations.map((l) => ({
    print: printAround(bitmap, l),
    viewport: l.viewport,
    passwordStep: l.passwordStep,
    frameId: l.frameId,
  }));
  bitmap.close();
  return results;
}

function printAround(bitmap: ImageBitmap, location: FieldLocation): Int8Array {
  const ctx = new OffscreenCanvas(IMAGE_W, IMAGE_H).getContext('2d')!;
  // Draw the whole screenshot, scaled and moved so that the area fills the
  // canvas. What falls outside the window stays transparent.
  const scale = IMAGE_W / AREA.width; // canvas pixels per CSS pixel
  const left = location.x + AREA.left;
  const top = location.y + location.height / 2 + AREA.top;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    bitmap,
    -left * scale,
    -top * scale,
    location.viewport.width * scale,
    (location.viewport.width * bitmap.height * scale) / bitmap.width,
  );
  return fingerprint(ctx.getImageData(0, 0, IMAGE_W, IMAGE_H).data);
}

export function newReference(capture: CaptureResult, url: string): VisualReference {
  const { origin, pathname } = new URL(url);
  return {
    id: crypto.randomUUID(),
    print: encode(capture.print),
    capturedAt: Date.now(),
    sourceUrl: origin + pathname,
    viewport: capture.viewport,
    passwordStep: capture.passwordStep,
  };
}

/** Similarity with the closest reference of a service, built-in ones included. */
export function serviceSimilarity(print: Int8Array, service: ProtectedService): number {
  const builtin = service.builtin ? builtinReferences.filter((r) => r.service === service.id) : [];
  let best = 0;
  for (const ref of [...builtin, ...service.references]) {
    const other = decode(ref.print);
    if (other) best = Math.max(best, similarity(print, other));
  }
  return best;
}

export function bestVisualMatch(
  print: Int8Array,
  services: readonly ProtectedService[],
  threshold: number,
): VisualMatch | null {
  let best: VisualMatch | null = null;
  for (const s of services) {
    const value = serviceSimilarity(print, s);
    if (value >= threshold && value > (best?.similarity ?? 0)) {
      best = { serviceId: s.id, serviceName: s.name, similarity: value };
    }
  }
  return best;
}
