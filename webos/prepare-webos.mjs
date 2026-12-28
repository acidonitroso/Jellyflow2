import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { transformCssForLegacyTv } from './compat-css.mjs';

/**
 * Prepares dist-webos/ for LG webOS (.ipk) packaging:
 * - Copies webos/appinfo.json into dist-webos/
 * - Generates icon80.png, icon130.png, and 1920x1080 splash.png using pure Node.js
 * - Rewrites dist-webos/index.html so the IIFE bundle loads cleanly over file:// on webOS 4–24
 */

const distDir = path.resolve(process.cwd(), 'dist-webos');
const appInfoSrc = path.resolve(process.cwd(), 'webos', 'appinfo.json');

if (!fs.existsSync(distDir)) {
  console.error('Cartella dist-webos/ non trovata. Esegui prima: JELLYFLOW_TARGET=webos npm run build');
  process.exit(1);
}

// ---------- Pure Node.js PNG encoder ----------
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

function encodePng(width, height, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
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

function renderWebOSIcon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const circleR = size * 0.31;

  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const idx = y * (size * 4 + 1) + 1 + x * 4;
      const grad = y / size;
      let r = Math.round(9 + grad * 8);
      let g = Math.round(10 + grad * 9);
      let b = Math.round(14 + grad * 16);

      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= circleR) {
        const t = dist / circleR;
        r = Math.round(37 - t * 8);
        g = Math.round(99 - t * 18);
        b = Math.round(235 - t * 20);
      }

      if (
        pointInTriangle(
          x,
          y,
          cx - size * 0.085,
          cy - size * 0.16,
          cx - size * 0.085,
          cy + size * 0.16,
          cx + size * 0.18,
          cy
        )
      ) {
        r = 248;
        g = 250;
        b = 252;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  return encodePng(size, size, raw);
}

function renderWebOSSplash(width = 1920, height = 1080) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  const cx = width / 2;
  const cy = height / 2;
  const circleR = 92;

  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 4;
      let r = 9;
      let g = 9;
      let b = 11;

      const dx = x - cx;
      const dy = y - cy;
      if (Math.abs(dx) < 260 && Math.abs(dy) < 260) {
        const dist = Math.hypot(dx, dy);
        if (dist < 260) {
          const glow = Math.pow(1 - dist / 260, 2) * 0.25;
          r = Math.round(r + 37 * glow);
          g = Math.round(g + 99 * glow);
          b = Math.round(b + 235 * glow);
        }
        if (dist <= circleR) {
          const t = dist / circleR;
          r = Math.round(37 - t * 8);
          g = Math.round(99 - t * 18);
          b = Math.round(235 - t * 20);
        }
        if (
          pointInTriangle(
            x,
            y,
            cx - 26,
            cy - 44,
            cx - 26,
            cy + 44,
            cx + 50,
            cy
          )
        ) {
          r = 248;
          g = 250;
          b = 252;
        }
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  return encodePng(width, height, raw);
}

// 1. Copy appinfo.json, clean unused duplicates & generate webOS PNG assets
fs.rmSync(path.join(distDir, 'src'), { recursive: true, force: true });
fs.rmSync(path.join(distDir, 'assets', 'aistudio'), { recursive: true, force: true });
fs.copyFileSync(appInfoSrc, path.join(distDir, 'appinfo.json'));
fs.writeFileSync(path.join(distDir, 'icon80.png'), renderWebOSIcon(80));
fs.writeFileSync(path.join(distDir, 'icon130.png'), renderWebOSIcon(130));
fs.writeFileSync(path.join(distDir, 'splash.png'), renderWebOSSplash(1920, 1080));

// 2. Patch index.html for file:// classic IIFE execution on LG webOS
const indexPath = path.join(distDir, 'index.html');
if (fs.existsSync(indexPath)) {
  let html = fs.readFileSync(indexPath, 'utf8');
  let scriptSrc = './assets/jellyflow.js';

  html = html.replace(
    /<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/gi,
    (_full, src) => {
      scriptSrc = src;
      return '';
    }
  );
  html = html.replace(/\s+crossorigin(?:="[^"]*")?/gi, '');
  const flexGapDetectScript =
    `<script>(function(){try{var f=document.createElement('div');f.style.display='flex';f.style.flexDirection='column';f.style.rowGap='1px';f.appendChild(document.createElement('div'));f.appendChild(document.createElement('div'));document.documentElement.appendChild(f);var ok=f.scrollHeight===1;f.parentNode.removeChild(f);if(!ok)document.documentElement.className+=' no-flex-gap';}catch(e){}})();</script>`;
  html = html.replace(/<\/head>/i, `    ${flexGapDetectScript}\n  </head>`);
  html = html.replace(
    /<\/body>/i,
    `    <script defer src="${scriptSrc}"></script>\n  </body>`
  );
  fs.writeFileSync(indexPath, html, 'utf8');
}

// 3. Ensure CSS assets are flattened and TV-scaled for LG webOS 4–24 Chromium compatibility
const assetsDir = path.join(distDir, 'assets');
if (fs.existsSync(assetsDir)) {
  for (const entry of fs.readdirSync(assetsDir)) {
    if (!entry.endsWith('.css')) continue;
    const cssPath = path.join(assetsDir, entry);
    const rawCss = fs.readFileSync(cssPath, 'utf8');
    if (rawCss.includes('@layer') || rawCss.includes('padding-inline')) {
      const compatCss = transformCssForLegacyTv(rawCss, {
        legacyFocusFallback: true,
        tvScale: true,
      });
      fs.writeFileSync(cssPath, compatCss, 'utf8');
    }
  }
}

console.log('LG webOS package directory prepared cleanly in dist-webos/.');
