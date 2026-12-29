import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const OUT_DIR = path.resolve(import.meta.dir, "..", "src-tauri", "icons");
fs.mkdirSync(OUT_DIR, { recursive: true });

type Rgba = [number, number, number, number];

const INK: Rgba = [10, 11, 14, 1];
const BODY_LIGHT: Rgba = [236, 237, 241, 1];
const BODY_BASE: Rgba = [59, 87, 198, 1];
const BODY_BASE_LIGHT: Rgba = [157, 178, 247, 1];
const ROOF: Rgba = [85, 112, 210, 1];
const RIM: Rgba = [110, 138, 230, 1];
const BODY_ACCENT: Rgba = [157, 178, 247, 1];
const BODY_ACCENT_DARK: Rgba = [125, 151, 234, 1];
const STEM: Rgba = [85, 112, 210, 1];
const CHEEK: Rgba = [157, 178, 247, 0.5];

function over(base: Rgba, top: Rgba): Rgba {
  const a = top[3] + base[3] * (1 - top[3]);
  if (a <= 0) return [0, 0, 0, 0];
  return [
    (top[0] * top[3] + base[0] * base[3] * (1 - top[3])) / a,
    (top[1] * top[3] + base[1] * base[3] * (1 - top[3])) / a,
    (top[2] * top[3] + base[2] * base[3] * (1 - top[3])) / a,
    a,
  ];
}

function inRoundedRect(x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number): boolean {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  if (dx <= 0 && dy <= 0) return true;
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return ox * ox + oy * oy <= r * r;
}

function inEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number, rot = 0): boolean {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const px = (x - cx) * cos + (y - cy) * sin;
  const py = -(x - cx) * sin + (y - cy) * cos;
  return (px * px) / (rx * rx) + (py * py) / (ry * ry) <= 1;
}

function inTopDome(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  if (y > cy) return false;
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

function sample(u: number, v: number): Rgba {
  let color: Rgba = [0, 0, 0, 0];
  if (!inRoundedRect(u, v, 0.5, 0.5, 0.5, 0.5, 0.225)) return color;

  const shade = Math.max(0, Math.min(1, (u + v) / 2));
  color = [22 - shade * 12, 24 - shade * 13, 30 - shade * 16, 1];
  const glow = Math.max(0, Math.min(1, 1 - Math.hypot(u - 0.5, v - 0.52) / 0.46));
  color = over(color, [59, 87, 198, 0.42 * glow * glow]);

  if (inRoundedRect(u, v, 0.39, 0.8, 0.058, 0.036, 0.03)) color = over(color, INK);
  if (inRoundedRect(u, v, 0.61, 0.8, 0.058, 0.036, 0.03)) color = over(color, INK);
  if (inRoundedRect(u, v, 0.39, 0.795, 0.048, 0.027, 0.024)) color = over(color, BODY_LIGHT);
  if (inRoundedRect(u, v, 0.61, 0.795, 0.048, 0.027, 0.024)) color = over(color, BODY_LIGHT);

  if (u > 0.478 && u < 0.522 && v > 0.08 && v < 0.25) color = over(color, INK);
  if (u > 0.486 && u < 0.514 && v > 0.08 && v < 0.25) color = over(color, STEM);
  if (inEllipse(u, v, 0.432, 0.102, 0.075, 0.044, -0.62)) color = over(color, INK);
  if (inEllipse(u, v, 0.57, 0.094, 0.075, 0.044, 0.58)) color = over(color, INK);
  if (inEllipse(u, v, 0.435, 0.1, 0.063, 0.033, -0.62)) color = over(color, BODY_ACCENT);
  if (inEllipse(u, v, 0.568, 0.092, 0.063, 0.033, 0.58)) color = over(color, BODY_ACCENT_DARK);

  if (inRoundedRect(u, v, 0.5, 0.545, 0.243, 0.258, 0.165)) color = over(color, INK);
  if (inRoundedRect(u, v, 0.5, 0.545, 0.224, 0.239, 0.15)) color = over(color, BODY_LIGHT);

  const wave = 0.645 + 0.011 * Math.sin(u * 46);
  if (inRoundedRect(u, v, 0.5, 0.545, 0.224, 0.239, 0.15) && v > wave) {
    color = over(color, BODY_BASE);
    const kernel = Math.sin(u * 83) * Math.sin(v * 97);
    if (kernel > 0.55) color = over(color, [223, 230, 255, 0.72]);
    if (v < wave + 0.022) color = over(color, BODY_BASE_LIGHT);
  }

  if (inEllipse(u, v, 0.42, 0.528, 0.042, 0.026)) color = over(color, CHEEK);
  if (inEllipse(u, v, 0.58, 0.528, 0.042, 0.026)) color = over(color, CHEEK);

  if (inEllipse(u, v, 0.424, 0.474, 0.029, 0.036)) color = over(color, INK);
  if (inEllipse(u, v, 0.576, 0.474, 0.029, 0.036)) color = over(color, INK);
  if (inEllipse(u, v, 0.433, 0.463, 0.0105, 0.012)) color = over(color, [238, 241, 255, 1]);
  if (inEllipse(u, v, 0.585, 0.463, 0.0105, 0.012)) color = over(color, [238, 241, 255, 1]);

  const mouthDist = Math.hypot(u - 0.5, v - 0.505);
  if (Math.abs(mouthDist - 0.052) < 0.013 && v > 0.527 && Math.abs(u - 0.5) < 0.045) color = over(color, INK);

  if (inTopDome(u, v, 0.5, 0.318, 0.326, 0.17)) color = over(color, INK);
  if (inTopDome(u, v, 0.5, 0.31, 0.308, 0.154)) color = over(color, ROOF);

  if (inRoundedRect(u, v, 0.5, 0.326, 0.332, 0.04, 0.04)) color = over(color, INK);
  if (inRoundedRect(u, v, 0.5, 0.326, 0.317, 0.028, 0.028)) color = over(color, RIM);

  const shine = Math.hypot((u - 0.335) / 0.022, (v - 0.46) / 0.085);
  if (shine < 1 && v > 0.37 && v < 0.72) color = over(color, [255, 255, 255, 0.34]);

  return color;
}

function render(size: number): Buffer {
  const samples = size <= 64 ? 5 : 3;
  const data = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (px + (sx + 0.5) / samples) / size;
          const v = (py + (sy + 0.5) / samples) / size;
          const c = sample(u, v);
          r += c[0] * c[3];
          g += c[1] * c[3];
          b += c[2] * c[3];
          a += c[3];
        }
      }
      const total = samples * samples;
      const alpha = a / total;
      const index = (py * size + px) * 4;
      if (alpha > 0) {
        data[index] = Math.round(Math.min(255, r / a));
        data[index + 1] = Math.round(Math.min(255, g / a));
        data[index + 2] = Math.round(Math.min(255, b / a));
        data[index + 3] = Math.round(alpha * 255);
      }
    }
  }
  return data;
}

const crcTable: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(size: number, rgba: Buffer): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let row = 0; row < size; row++) {
    raw[row * (size * 4 + 1)] = 0;
    rgba.copy(raw, row * (size * 4 + 1) + 1, row * size * 4, (row + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

const cache = new Map<number, Buffer>();
function png(size: number): Buffer {
  let value = cache.get(size);
  if (!value) {
    value = encodePng(size, render(size));
    cache.set(size, value);
  }
  return value;
}

function encodeIco(sizes: number[]): Buffer {
  const images = sizes.map((size) => ({ size, data: png(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const entries: Buffer[] = [];
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += image.data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

function encodeIcns(entries: Array<{ type: string; size: number }>): Buffer {
  const chunks = entries.map((entry) => {
    const data = png(entry.size);
    const header = Buffer.alloc(8);
    header.write(entry.type, 0, "ascii");
    header.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([header, data]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write("icns", 0, "ascii");
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

const files: Array<[string, Buffer]> = [
  ["icon.png", png(512)],
  ["32x32.png", png(32)],
  ["128x128.png", png(128)],
  ["128x128@2x.png", png(256)],
  ["icon.ico", encodeIco([16, 24, 32, 48, 64, 256])],
  ["icon.icns", encodeIcns([
    { type: "ic07", size: 128 },
    { type: "ic08", size: 256 },
    { type: "ic09", size: 512 },
    { type: "ic11", size: 32 },
    { type: "ic12", size: 64 },
  ])],
];

for (const [name, data] of files) {
  fs.writeFileSync(path.join(OUT_DIR, name), data);
  console.log(`${name}: ${data.length} bytes`);
}
