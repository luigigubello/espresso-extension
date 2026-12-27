// Takes a screenshot and turns the area around the login field into a
// fingerprint, and the marks above it into small grids. The image itself is
// discarded right away.
// Only the visible area of the *active* tab can be captured, so callers must
// make sure the tab is active (otherwise we would look at another page).

import { AREA, encode, fingerprint, IMAGE_H, IMAGE_W } from '../shared/fingerprint.ts';
import { findMarks, logoPrint, markIn } from '../shared/logo.ts';
import type { FieldLocation, FrameField, TabMessage } from '../shared/messages.ts';
import type { VisualReference } from '../shared/types.ts';
import type { Look } from '../shared/visual.ts';
import { frameFields } from './ask.ts';

let lastCapture = 0;

export interface CaptureResult extends Look {
  /** The mark that the page calls its logo. */
  logo: Int8Array | null;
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
    ...marksAbove(bitmap, l),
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

/** How far from the field, to its left and right, a mark may be. */
const MARKS_REACH = 800;

function marksAbove(bitmap: ImageBitmap, { x, y, height, viewport, logo }: FieldLocation): Pick<CaptureResult, 'marks' | 'logo'> {
  const left = Math.max(0, Math.floor(x) - MARKS_REACH);
  const w = Math.ceil(Math.min(viewport.width, x + MARKS_REACH)) - left;
  const h = Math.floor(y + height / 2);
  if (w < 1 || h < 1) return { marks: [], logo: null };
  // One pixel for each CSS pixel.
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, -left, 0, viewport.width, (viewport.width * bitmap.height) / bitmap.width);
  const picture = ctx.getImageData(0, 0, w, h);
  const boxes = findMarks(picture);
  const own = logo && markIn({ ...logo, x: logo.x - left }, boxes);
  return { marks: boxes.map((b) => logoPrint(picture, b)), logo: own && logoPrint(picture, own) };
}

export function newReference(capture: CaptureResult, url: string): VisualReference {
  const { origin, pathname } = new URL(url);
  return {
    id: crypto.randomUUID(),
    print: encode(capture.print),
    ...(capture.logo && { logo: encode(capture.logo) }),
    capturedAt: Date.now(),
    sourceUrl: origin + pathname,
    viewport: capture.viewport,
    passwordStep: capture.passwordStep,
  };
}
