#!/usr/bin/env node
// Generates static/icons/*.png from the hand-drawn moka in assets/icon.png,
// without dependencies (zlib + a tiny PNG reader and writer).
//
// The drawing is never redrawn: it is only scaled, and its strokes are widened
// at small sizes, where they would be a fraction of a pixel and disappear.
// At 16 pixels the two lines on the base are left out.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

const SOURCE = 'assets/icon.png';
const OUT = 'static/icons';

// zoom: how much to enlarge the drawing inside the square.
// widen: how much to widen the strokes on each side, in pixels of the source.
// ribs: whether to keep the two lines on the base, which are a blur at 16 pixels.
const SIZES = {
  16: { zoom: 1.05, widen: 20, ribs: false },
  32: { zoom: 1.08, widen: 10, ribs: true },
  48: { zoom: 1.05, widen: 6, ribs: true },
  128: { zoom: 1, widen: 3, ribs: true },
};
const RIBS = { left: 308, right: 484, top: 520, bottom: 732 }; // where they are in the source
const CORNER = 0.2; // corner radius, as a fraction of the side

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Reads a square, 8-bit, non-interlaced RGB or RGBA PNG.
function decodePng(file) {
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[file[25]];
  if (!file.subarray(0, 8).equals(SIGNATURE) || width !== height || file[24] !== 8 || !channels || file[28] !== 0) {
    throw new Error(`${SOURCE} must be a square, 8-bit, non-interlaced RGB or RGBA PNG`);
  }
  const idat = [];
  for (let p = 8; p < file.length; p += 12 + file.readUInt32BE(p)) {
    if (file.toString('ascii', p + 4, p + 8) === 'IDAT') idat.push(file.subarray(p + 8, p + 8 + file.readUInt32BE(p)));
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? data[y * stride + i - channels] : 0;
      const up = y ? data[(y - 1) * stride + i] : 0;
      const corner = y && i >= channels ? data[(y - 1) * stride + i - channels] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const e = left + up - corner;
        const dl = Math.abs(e - left), du = Math.abs(e - up), dc = Math.abs(e - corner);
        guess = dl <= du && dl <= dc ? left : du <= dc ? up : corner;
      }
      data[y * stride + i] = raw[y * (stride + 1) + 1 + i] + guess;
    }
  }
  return { side: width, channels, data };
}

const { side, channels, data } = decodePng(readFileSync(SOURCE));
const BACKGROUND = [...data.subarray(0, 3)]; // the top left pixel
const STROKE = [255, 255, 255];

// 0 on the background, 1 on a stroke.
const ink = new Float32Array(side * side);
for (let i = 0; i < ink.length; i++) {
  ink[i] = Math.min(1, Math.max(0, (data[i * channels + 2] - BACKGROUND[2]) / (250 - BACKGROUND[2])));
}

const roundedSquare = (x, y) => {
  const cx = Math.min(Math.max(x, CORNER), 1 - CORNER), cy = Math.min(Math.max(y, CORNER), 1 - CORNER);
  return Math.hypot(x - cx, y - cy) <= CORNER;
};

// The strongest ink within `radius` pixels: widens every stroke by that much.
function widened(x, y, radius, ribs) {
  let max = 0;
  const r = Math.ceil(radius);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const sx = x + dx, sy = y + dy;
      if (sx < 0 || sy < 0 || sx >= side || sy >= side) continue;
      if (!ribs && sx >= RIBS.left && sx < RIBS.right && sy >= RIBS.top && sy < RIBS.bottom) continue;
      max = Math.max(max, ink[sy * side + sx]);
    }
  }
  return max;
}

function render(size, { zoom, widen, ribs }) {
  const buf = Buffer.alloc(size * size * 4);
  const S = 8; // samples per pixel, on each axis
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let inside = 0, white = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const x = (px + (sx + 0.5) / S) / size, y = (py + (sy + 0.5) / S) / size;
          if (!roundedSquare(x, y)) continue;
          inside++;
          white += widened(Math.floor(((x - 0.5) / zoom + 0.5) * side), Math.floor(((y - 0.5) / zoom + 0.5) * side), widen, ribs);
        }
      }
      if (!inside) continue;
      const i = (py * size + px) * 4, t = white / inside;
      for (let c = 0; c < 3; c++) buf[i + c] = Math.round(BACKGROUND[c] + (STROKE[c] - BACKGROUND[c]) * t);
      buf[i + 3] = Math.round((inside / (S * S)) * 255);
    }
  }
  return buf;
}

mkdirSync(OUT, { recursive: true });
for (const [size, options] of Object.entries(SIZES)) {
  writeFileSync(`${OUT}/${size}.png`, encodePng(Number(size), render(Number(size), options)));
}
console.log(`Icons written to ${OUT}/`);
