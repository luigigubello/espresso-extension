// Takes a screenshot and turns the area around the login field into a
// fingerprint. The image itself is discarded right away.
// Only the visible area of the *active* tab can be captured, so callers must
// make sure the tab is active (otherwise we would look at another page).

import builtinReferences from '../../data/builtin-references.json' with { type: 'json' };
import { AREA, decode, encode, fingerprint, IMAGE_H, IMAGE_W, similarity } from '../shared/fingerprint.ts';
import type { FieldLocation, TabMessage } from '../shared/messages.ts';
import type { VisualMatch } from '../shared/scoring.ts';
import type { ProtectedService, VisualReference } from '../shared/types.ts';

let lastCapture = 0;

export interface CaptureResult {
  print: Int8Array;
  viewport: { width: number; height: number };
  passwordStep: boolean;
}

/** Where the login field is now. The page hides our banner, if any, until it gets 'located'. */
async function askLocation(tabId: number): Promise<FieldLocation | null> {
  return (await chrome.tabs.sendMessage(tabId, { type: 'locate' } satisfies TabMessage)) as FieldLocation | null;
}

function showBannerAgain(tabId: number): void {
  chrome.tabs.sendMessage(tabId, { type: 'located' } satisfies TabMessage).catch(() => {});
}

/** Like captureLogin(), without the screenshot. */
export async function locateLogin(tabId: number): Promise<FieldLocation | null> {
  const location = await askLocation(tabId).catch(() => null);
  showBannerAgain(tabId);
  return location;
}

export async function captureLogin(tabId: number): Promise<CaptureResult | null> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || tab.windowId === undefined) return null;

  // Chrome allows ~2 captures per second.
  const wait = lastCapture + 600 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCapture = Date.now();

  let dataUrl: string;
  let location: FieldLocation | null;
  try {
    location = await askLocation(tabId);
    if (!location) return null;
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch {
    return null; // e.g. missing permission, or the user switched tab
  } finally {
    showBannerAgain(tabId);
  }
  // Re-check: the user may have switched tab while we waited.
  const after = await chrome.tabs.get(tabId);
  if (!after.active) return null;

  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const canvas = new OffscreenCanvas(IMAGE_W, IMAGE_H);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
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
  bitmap.close();
  return {
    print: fingerprint(ctx.getImageData(0, 0, IMAGE_W, IMAGE_H).data),
    viewport: location.viewport,
    passwordStep: location.passwordStep,
  };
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
