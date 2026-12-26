// Generates build/icon.ico (16/32/48/64/128/256 px) — a warm dark rounded
// square with the amber "K" mark, matching the launcher's glass/amber style.
// Pure Node (zlib only), no external dependencies.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const SIZES = [16, 32, 48, 64, 128, 256];

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function roundedBoxSdf(px, py, cx, cy, half, radius) {
  const qx = Math.abs(px - cx) - (half - radius);
  const qy = Math.abs(py - cy) - (half - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function capsuleSdf(px, py, ax, ay, bx, by, radius) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h) - radius;
}

function renderIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / size;
      const py = (y + 0.5) / size;

      // Rounded-square plate.
      const plateDist = roundedBoxSdf(px, py, 0.5, 0.5, 0.46, 0.21);
      const plateAlpha = smoothstep(0.004, -0.004, plateDist);

      // Background gradient + warm glow.
      const gradient = clamp((py - 0.04) / 0.92);
      let r = mix(28, 11, gradient);
      let g = mix(35, 14, gradient);
      let b = mix(48, 20, gradient);
      const glow = Math.exp(-(((px - 0.5) ** 2 + (py - 0.28) ** 2) / 0.11));
      r += 48 * glow;
      g += 32 * glow;
      b += 8 * glow;

      // Amber inner border ring.
      const ringDist = Math.abs(plateDist + 0.028) - 0.012;
      const ringAlpha = smoothstep(0.006, -0.006, ringDist) * 0.7;
      r = mix(r, 229, ringAlpha);
      g = mix(g, 169, ringAlpha);
      b = mix(b, 60, ringAlpha);

      // Amber "K" mark (three capsules), with a vertical amber gradient.
      const kBar = capsuleSdf(px, py, 0.355, 0.27, 0.355, 0.73, 0.052);
      const kUp = capsuleSdf(px, py, 0.37, 0.505, 0.64, 0.27, 0.052);
      const kDown = capsuleSdf(px, py, 0.37, 0.505, 0.64, 0.73, 0.052);
      const kDist = Math.min(kBar, kUp, kDown);
      const kAlpha = smoothstep(0.008, -0.008, kDist);
      const kGrad = clamp((py - 0.25) / 0.5);
      const kr = mix(246, 224, kGrad);
      const kg = mix(196, 154, kGrad);
      const kb = mix(95, 44, kGrad);
      // Soft drop shadow under the K.
      const shadowAlpha = smoothstep(0.035, -0.02, Math.min(kBar, kUp, kDown) - 0.03) * 0.35;
      r = mix(r, 0, shadowAlpha);
      g = mix(g, 0, shadowAlpha);
      b = mix(b, 0, shadowAlpha);
      r = mix(r, kr, kAlpha);
      g = mix(g, kg, kAlpha);
      b = mix(b, kb, kAlpha);

      const index = (y * size + x) * 4;
      pixels[index] = Math.round(clamp(r, 0, 255));
      pixels[index + 1] = Math.round(clamp(g, 0, 255));
      pixels[index + 2] = Math.round(clamp(b, 0, 255));
      pixels[index + 3] = Math.round(plateAlpha * 255);
    }
  }
  return pixels;
}

// ---------------------------------------------------------------- PNG encoder

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crcBuf]);
}

function encodePng(size, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- ICO (BMP frames + 256 PNG)

function encodeBmpFrame(size, pixels) {
  const header = Buffer.alloc(40);
  const maskRowBytes = Math.ceil(size / 32) * 4;
  const pixelBytes = size * size * 4;
  const maskBytes = maskRowBytes * size;
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // height * 2 (XOR + AND mask)
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16); // BI_RGB
  header.writeUInt32LE(pixelBytes + maskBytes, 20);
  const body = Buffer.alloc(pixelBytes + maskBytes);
  // Bottom-up BGRA.
  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * size * 4;
    const dstRow = y * size * 4;
    for (let x = 0; x < size; x++) {
      body[dstRow + x * 4] = pixels[srcRow + x * 4 + 2];
      body[dstRow + x * 4 + 1] = pixels[srcRow + x * 4 + 1];
      body[dstRow + x * 4 + 2] = pixels[srcRow + x * 4];
      body[dstRow + x * 4 + 3] = pixels[srcRow + x * 4 + 3];
    }
  }
  // AND mask stays all zero (opaque); alpha channel carries transparency.
  return Buffer.concat([header, body]);
}

function encodeIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  const entries = [];
  let offset = 6 + frames.length * 16;
  for (const frame of frames) {
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size;
    entry[1] = frame.size >= 256 ? 0 : frame.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(frame.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += frame.data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...frames.map((frame) => frame.data)]);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "build");
await mkdir(outDir, { recursive: true });

const frames = SIZES.map((size) => {
  const pixels = renderIcon(size);
  const data = size >= 256 ? encodePng(size, pixels) : encodeBmpFrame(size, pixels);
  return { size, data };
});

const icoPath = path.join(outDir, "icon.ico");
await writeFile(icoPath, encodeIco(frames));
await writeFile(path.join(outDir, "icon-256.png"), encodePng(256, renderIcon(256)));
console.log(`Wrote ${icoPath} (${frames.length} sizes, ${(frames.reduce((sum, f) => sum + f.data.length, 0) / 1024).toFixed(1)} KB)`);
