import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Generates crisp 256x256 PNG (build/icon.png) and Windows ICO (build/icon.ico)
 * application icons for electron-builder using pure Node.js (zero external dependencies).
 */
const SIZE = 256;
const outDir = path.resolve(process.cwd(), 'build');
fs.mkdirSync(outDir, { recursive: true });

// RGBA raw scanlines with filter byte 0 per row
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);

function setPixel(x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const idx = y * (SIZE * 4 + 1) + 1 + x * 4;
  if (a === 255) {
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = 255;
  } else {
    const alpha = a / 255;
    raw[idx] = Math.round(r * alpha + raw[idx] * (1 - alpha));
    raw[idx + 1] = Math.round(g * alpha + raw[idx + 1] * (1 - alpha));
    raw[idx + 2] = Math.round(b * alpha + raw[idx + 2] * (1 - alpha));
    raw[idx + 3] = 255;
  }
}

function insideRoundedRect(x, y, rx, ry, rw, rh, radius) {
  if (x < rx || x >= rx + rw || y < ry || y >= ry + rh) return false;
  const cx = Math.max(rx + radius, Math.min(rx + rw - radius, x));
  const cy = Math.max(ry + radius, Math.min(ry + rh - radius, y));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (denom === 0) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  for (let x = 0; x < SIZE; x++) {
    if (!insideRoundedRect(x, y, 12, 12, SIZE - 24, SIZE - 24, 54)) {
      const idx = y * (SIZE * 4 + 1) + 1 + x * 4;
      raw[idx] = 0;
      raw[idx + 1] = 0;
      raw[idx + 2] = 0;
      raw[idx + 3] = 0;
      continue;
    }

    const grad = y / SIZE;
    let r = Math.round(12 + grad * 8);
    let g = Math.round(13 + grad * 10);
    let b = Math.round(18 + grad * 16);

    if (!insideRoundedRect(x, y, 15, 15, SIZE - 30, SIZE - 30, 51)) {
      r = 46;
      g = 52;
      b = 68;
    }

    setPixel(x, y, r, g, b, 255);

    const dx = x - SIZE / 2;
    const dy = y - SIZE / 2;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist <= 74) {
      const t = dist / 74;
      setPixel(
        x,
        y,
        Math.round(37 - t * 8),
        Math.round(99 - t * 18),
        Math.round(235 - t * 20),
        255
      );
    }

    if (pointInTriangle(x, y, 107, 89, 107, 167, 171, 128)) {
      setPixel(x, y, 248, 250, 252, 255);
    }
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const idat = zlib.deflateSync(raw, { level: 9 });
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  makeChunk('IHDR', ihdr),
  makeChunk('IDAT', idat),
  makeChunk('IEND', Buffer.alloc(0)),
]);

const pngPath = path.join(outDir, 'icon.png');
fs.writeFileSync(pngPath, png);

// Standard Windows Vista+ 256x256 PNG-in-ICO container (6-byte ICONDIR + 16-byte ICONDIRENTRY + PNG)
const icoHeader = Buffer.alloc(22);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type = ICO
icoHeader.writeUInt16LE(1, 4); // count = 1 image
icoHeader[6] = 0; // width: 0 means 256px
icoHeader[7] = 0; // height: 0 means 256px
icoHeader[8] = 0; // color palette count
icoHeader[9] = 0; // reserved
icoHeader.writeUInt16LE(1, 10); // color planes
icoHeader.writeUInt16LE(32, 12); // bits per pixel
icoHeader.writeUInt32LE(png.length, 14); // image size in bytes
icoHeader.writeUInt32LE(22, 18); // offset to PNG payload

const icoPath = path.join(outDir, 'icon.ico');
fs.writeFileSync(icoPath, Buffer.concat([icoHeader, png]));

console.log(`Generated JellyFlow icons: ${pngPath} & ${icoPath}`);
