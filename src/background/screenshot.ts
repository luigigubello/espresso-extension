// Screenshot capture and perceptual hashing.
// Only the visible area of the *active* tab can be captured, so callers must
// make sure the tab is active (otherwise we would hash another page).

import { compareHashSets, hashScreenshot, rgbaToGray } from '../shared/dhash.ts';
import type { VisualMatch } from '../shared/scoring.ts';
import type { ProtectedService } from '../shared/types.ts';

const WORK_WIDTH = 192; // resolution used for hashing
let lastCapture = 0;

export interface CaptureResult {
  hashes: string[];
  viewport: { width: number; height: number };
}

export async function captureTabHashes(tabId: number): Promise<CaptureResult | null> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || tab.windowId === undefined) return null;

  // Chrome allows ~2 captures per second.
  const wait = lastCapture + 600 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCapture = Date.now();

  let dataUrl: string;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch {
    return null; // e.g. missing permission, or the user switched tab
  }
  // Re-check: the user may have switched tab while we waited.
  const after = await chrome.tabs.get(tabId);
  if (!after.active) return null;

  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  const width = WORK_WIDTH;
  const height = Math.max(1, Math.round((bitmap.height / bitmap.width) * WORK_WIDTH));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  const viewport = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, width, height);
  return { hashes: hashScreenshot(rgbaToGray(data, width, height), width, height), viewport };
}

export function bestVisualMatch(
  hashes: string[],
  services: readonly ProtectedService[],
  threshold: number,
): VisualMatch | null {
  let best: VisualMatch | null = null;
  for (const s of services) {
    for (const ref of s.references) {
      const sim = compareHashSets(hashes, ref.hashes);
      if (sim >= threshold && (!best || sim > best.similarity)) {
        best = { serviceId: s.id, serviceName: s.name, similarity: sim };
      }
    }
  }
  return best;
}
