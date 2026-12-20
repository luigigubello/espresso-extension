// Perceptual "difference hash" (dHash). Pure functions on grayscale buffers.
//
// dHash is cheap and works offline, but it is sensitive to layout changes
// (viewport size, banners, translated text). That is why every service keeps
// several references and we hash both the full frame and a centred crop, where
// login cards usually sit.

export const HASH_SIZE = 16; // 16x16 = 256 bits

export function rgbaToGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Float32Array {
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
  }
  return gray;
}

/** Area-average resize of a grayscale buffer. */
export function resizeGray(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const dst = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * sh) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * sw) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / dw));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * sw;
        for (let xx = x0; xx < x1; xx++) sum += src[row + xx]!;
      }
      dst[y * dw + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return dst;
}

export function cropGray(
  src: Float32Array,
  sw: number,
  sh: number,
  rect: { x: number; y: number; w: number; h: number },
): Float32Array {
  const out = new Float32Array(rect.w * rect.h);
  for (let y = 0; y < rect.h; y++) {
    out.set(src.subarray((rect.y + y) * sw + rect.x, (rect.y + y) * sw + rect.x + rect.w), y * rect.w);
  }
  return out;
}

export function dhash(gray: Float32Array, width: number, height: number, size = HASH_SIZE): string {
  const small = resizeGray(gray, width, height, size + 1, size);
  const bits: number[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      bits.push(small[y * (size + 1) + x]! < small[y * (size + 1) + x + 1]! ? 1 : 0);
    }
  }
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) {
    hex += ((bits[i]! << 3) | (bits[i + 1]! << 2) | (bits[i + 2]! << 1) | bits[i + 3]!).toString(16);
  }
  return hex;
}

/** Returns [fullFrameHash, centreCropHash]. */
export function hashScreenshot(gray: Float32Array, width: number, height: number): string[] {
  const crop = {
    x: Math.floor(width * 0.25),
    y: Math.floor(height * 0.1),
    w: Math.max(1, Math.floor(width * 0.5)),
    h: Math.max(1, Math.floor(height * 0.75)),
  };
  return [dhash(gray, width, height), dhash(cropGray(gray, width, height, crop), crop.w, crop.h)];
}

export function hammingHex(a: string, b: string): number {
  if (a.length !== b.length) return Math.max(a.length, b.length) * 4;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

export function similarity(a: string, b: string): number {
  const bits = Math.max(a.length, b.length) * 4;
  return bits ? 1 - hammingHex(a, b) / bits : 0;
}

/** Mean similarity of hash pairs (full frame, centre crop). */
export function compareHashSets(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) total += similarity(a[i]!, b[i]!);
  return total / n;
}
