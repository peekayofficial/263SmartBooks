import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const publicDir = path.join(process.cwd(), 'public');
const iconsDir = path.join(publicDir, 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function decodePng(filePath) {
  const buf = fs.readFileSync(filePath);
  let pos = 8;
  let w = 0;
  let h = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
    } else if (type === 'IDAT') {
      idats.push(data);
    }
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const bpp = 4;
  const stride = w * bpp;
  const rgba = Buffer.alloc(h * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x];
      const a = x >= bpp ? rgba[rowOut + x - bpp] : 0;
      const b = y > 0 ? rgba[rowOut - stride + x] : 0;
      const c = x >= bpp && y > 0 ? rgba[rowOut + x - stride - bpp] : 0;
      rgba[rowOut + x] =
        filter === 0
          ? val
          : filter === 1
            ? (val + a) & 255
            : filter === 2
              ? (val + b) & 255
              : filter === 3
                ? (val + ((a + b) >> 1)) & 255
                : (val + paeth(a, b, c)) & 255;
    }
  }
  return { w, h, rgba };
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Multi-stop vibrant app blue gradient matching 263 Smartbooks login & hero surfaces:
 * Deep Royal Navy (#0b1736) -> Sapphire (#122b66) -> Vibrant Royal Blue (#1d4ed8) -> Electric Sky (#0ea5e9)
 */
function sampleAppBlueGradient(nx, ny) {
  const t = clamp(nx * 0.58 + ny * 0.42, 0, 1);
  const stops = [
    [0.0, [11, 23, 54]],    // #0b1736
    [0.35, [18, 43, 102]],  // #122b66
    [0.72, [29, 78, 216]],  // #1d4ed8
    [1.0, [14, 165, 233]],  // #0ea5e9
  ];

  let r = 29;
  let g = 78;
  let b = 216;
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const k = (t - t0) / (t1 - t0);
      r = lerp(c0[0], c1[0], k);
      g = lerp(c0[1], c1[1], k);
      b = lerp(c0[2], c1[2], k);
      break;
    }
  }

  // Subtle top-right radial azure gleam for depth
  const dx = nx - 0.82;
  const dy = ny - 0.18;
  const glow = Math.exp(-(dx * dx + dy * dy) * 4.5) * 0.28;
  r = clamp(r + glow * 45, 0, 255);
  g = clamp(g + glow * 95, 0, 255);
  b = clamp(b + glow * 40, 0, 255);

  return [r, g, b];
}

/**
 * Extracts white "263" glyph weight (0..1) inside the square mark/badge regardless of
 * whether the source badge was solid #0f75bc or already blue-gradient.
 */
function extractBadgeTextMask(src, regionMaxX) {
  const { w, h, rgba } = src;
  const mask = new Float32Array(w * h);
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < Math.min(w, regionMaxX); x++) {
      const idx = (y * w + x) * 4;
      const a = rgba[idx + 3];
      if (a > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      // White text starts blending upward above the low red channel (max ~37 in gradient/flat blue)
      if (a > 40 && r > 38 && g > 80 && b > 140) {
        mask[y * w + x] = clamp((r - 38) / (255 - 38), 0, 1);
      }
    }
  }
  return {
    mask,
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      bw: Math.max(1, maxX - minX),
      bh: Math.max(1, maxY - minY),
    },
  };
}

function sampleMaskBilinear(mask, sw, sh, sx, sy) {
  const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
  const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
  const x1 = Math.min(sw - 1, x0 + 1);
  const y1 = Math.min(sh - 1, y0 + 1);
  const fx = sx - x0;
  const fy = sy - y0;
  const v00 = mask[y0 * sw + x0];
  const v10 = mask[y0 * sw + x1];
  const v01 = mask[y1 * sw + x0];
  const v11 = mask[y1 * sw + x1];
  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
}

/**
 * Renders a crisp square icon at any target size using the high-res 263 glyph mask
 * plus a smooth rounded-rect alpha mask (or full-bleed for maskable/iOS).
 */
function renderGradientMark(markSrc, markMask, targetSize, options = { fullBleed: false, textScale: 1.0 }) {
  const rgba = Buffer.alloc(targetSize * targetSize * 4);
  const { bounds } = markMask;
  const padRatio = options.fullBleed ? 0.0 : 0.02;
  const radius = options.fullBleed ? 0 : targetSize * 0.21;

  for (let y = 0; y < targetSize; y++) {
    for (let x = 0; x < targetSize; x++) {
      const idx = (y * targetSize + x) * 4;
      let alpha = 255;

      if (!options.fullBleed) {
        const margin = targetSize * padRatio;
        const left = margin;
        const top = margin;
        const right = targetSize - 1 - margin;
        const bottom = targetSize - 1 - margin;
        const cx = Math.min(Math.max(x, left + radius), right - radius);
        const cy = Math.min(Math.max(y, top + radius), bottom - radius);
        const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        if (dist > radius + 0.6) alpha = 0;
        else if (dist > radius - 0.6) alpha = Math.round(255 * ((radius + 0.6 - dist) / 1.2));
      }

      if (alpha === 0) {
        rgba[idx + 3] = 0;
        continue;
      }

      const nx = x / Math.max(1, targetSize - 1);
      const ny = y / Math.max(1, targetSize - 1);
      let [r, g, b] = sampleAppBlueGradient(nx, ny);

      // Subtle bright top/outer bevel highlight inside rounded corners
      if (!options.fullBleed) {
        const margin = targetSize * padRatio;
        const cx = Math.min(Math.max(x, margin + radius), targetSize - 1 - margin - radius);
        const cy = Math.min(Math.max(y, margin + radius), targetSize - 1 - margin - radius);
        const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        if (dist > radius - Math.max(1.5, targetSize * 0.012)) {
          r = lerp(r, 96, 0.55);
          g = lerp(g, 165, 0.55);
          b = lerp(b, 250, 0.55);
        }
      }

      // Map target coordinate back to centered source badge coordinates
      const u = ((x / targetSize - 0.5) / options.textScale) + 0.5;
      const v = ((y / targetSize - 0.5) / options.textScale) + 0.5;
      let textW = 0;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const sx = bounds.minX + u * bounds.bw;
        const sy = bounds.minY + v * bounds.bh;
        textW = sampleMaskBilinear(markMask.mask, markSrc.w, markSrc.h, sx, sy);
        if (textW > 0.12) {
          textW = clamp((textW - 0.08) / 0.88, 0, 1);
        }
      }

      rgba[idx] = Math.round(lerp(r, 255, textW));
      rgba[idx + 1] = Math.round(lerp(g, 255, textW));
      rgba[idx + 2] = Math.round(lerp(b, 255, textW));
      rgba[idx + 3] = alpha;
    }
  }
  return rgba;
}

/**
 * Updates wide logos (263smartbooks-logo.png & 263smartbooks-logo-dark.png) by
 * replacing ONLY the left 263 rounded-square badge with the vibrant blue gradient
 * while keeping the right-hand "263smartbooks" wordmark crisp and intact.
 */
function upgradeWideLogoBadge(filePath) {
  const src = decodePng(filePath);
  const { w, h, rgba } = src;

  // Locate badge x-end before white wordmark gap
  let badgeMaxX = 0;
  let badgeMinX = w;
  let badgeMinY = h;
  let badgeMaxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < Math.floor(w * 0.34); x++) {
      const idx = (y * w + x) * 4;
      const r = rgba[idx];
      const b = rgba[idx + 2];
      const a = rgba[idx + 3];
      if (a > 20 && b > r + 25 && b > 60) {
        if (x < badgeMinX) badgeMinX = x;
        if (x > badgeMaxX) badgeMaxX = x;
        if (y < badgeMinY) badgeMinY = y;
        if (y > badgeMaxY) badgeMaxY = y;
      }
    }
  }

  // Expand 2px to include outer 1px anti-aliased edge
  badgeMinX = Math.max(0, badgeMinX - 2);
  badgeMaxX = Math.min(w - 1, badgeMaxX + 2);
  badgeMinY = Math.max(0, badgeMinY - 2);
  badgeMaxY = Math.min(h - 1, badgeMaxY + 2);

  const badgeRegionW = badgeMaxX - badgeMinX + 1;
  const badgeRegionH = badgeMaxY - badgeMinY + 1;
  const out = Buffer.from(rgba);

  for (let y = badgeMinY; y <= badgeMaxY; y++) {
    for (let x = badgeMinX; x <= badgeMaxX; x++) {
      const idx = (y * w + x) * 4;
      const a = out[idx + 3];
      if (a === 0) continue;

      const r = out[idx];
      const g = out[idx + 1];
      const b = out[idx + 2];
      // Skip dark background box if dark logo variant has black background outside rounded card
      const isBlackBg = r < 20 && g < 20 && b < 20;
      if (isBlackBg) continue;

      const nx = (x - badgeMinX) / Math.max(1, badgeRegionW - 1);
      const ny = (y - badgeMinY) / Math.max(1, badgeRegionH - 1);
      let [gr, gg, gb] = sampleAppBlueGradient(nx, ny);

      // Preserve crisp white "263" anti-aliased blend inside badge
      let textW = 0;
      if (r > 38 && g > 80 && b > 140) {
        textW = clamp((r - 38) / (255 - 38), 0, 1);
      } else if (r <= 12 && b <= 120) {
        // Soften outer 1px dark rim into luminous royal border
        gr = lerp(gr, 59, 0.35);
        gg = lerp(gg, 130, 0.35);
        gb = lerp(gb, 246, 0.35);
      }

      out[idx] = Math.round(lerp(gr, 255, textW));
      out[idx + 1] = Math.round(lerp(gg, 255, textW));
      out[idx + 2] = Math.round(lerp(gb, 255, textW));
    }
  }

  return encodePng(w, h, out);
}

function buildMultiSizeIco(pngEntries) {
  const count = pngEntries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const entry of pngEntries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(entry.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += entry.png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)]);
}

const markPath = path.join(publicDir, '263smartbooks-mark.png');
const markSrc = decodePng(markPath);
const markMask = extractBadgeTextMask(markSrc, markSrc.w);

// 1. Compact mark (256x256)
const mark256 = encodePng(256, 256, renderGradientMark(markSrc, markMask, 256, { fullBleed: false, textScale: 1.0 }));
fs.writeFileSync(markPath, mark256);

// 2. Wide logos (977x261 light/transparent & 1009x293 dark variant)
const logoLight = upgradeWideLogoBadge(path.join(publicDir, '263smartbooks-logo.png'));
fs.writeFileSync(path.join(publicDir, '263smartbooks-logo.png'), logoLight);
const logoDark = upgradeWideLogoBadge(path.join(publicDir, '263smartbooks-logo-dark.png'));
fs.writeFileSync(path.join(publicDir, '263smartbooks-logo-dark.png'), logoDark);

// 3. PWA + iOS + App Router PNG Icons
const icon192 = encodePng(192, 192, renderGradientMark(markSrc, markMask, 192, { fullBleed: false, textScale: 1.0 }));
const icon512 = encodePng(512, 512, renderGradientMark(markSrc, markMask, 512, { fullBleed: false, textScale: 1.0 }));
const iconMaskable512 = encodePng(
  512,
  512,
  renderGradientMark(markSrc, markMask, 512, { fullBleed: true, textScale: 0.82 })
);
const apple180 = encodePng(
  180,
  180,
  renderGradientMark(markSrc, markMask, 180, { fullBleed: true, textScale: 0.9 })
);

fs.writeFileSync(path.join(iconsDir, 'icon-192.png'), icon192);
fs.writeFileSync(path.join(iconsDir, 'icon-512.png'), icon512);
fs.writeFileSync(path.join(iconsDir, 'icon-maskable-512.png'), iconMaskable512);
fs.writeFileSync(path.join(iconsDir, 'apple-touch-icon.png'), apple180);
fs.writeFileSync(path.join(process.cwd(), 'src', 'app', 'icon.png'), icon192);

// 4. Multi-size favicon.ico (16, 32, 48, 256) for browsers & Windows Desktop app shortcut
const ico16 = encodePng(16, 16, renderGradientMark(markSrc, markMask, 16, { fullBleed: false, textScale: 1.06 }));
const ico32 = encodePng(32, 32, renderGradientMark(markSrc, markMask, 32, { fullBleed: false, textScale: 1.03 }));
const ico48 = encodePng(48, 48, renderGradientMark(markSrc, markMask, 48, { fullBleed: false, textScale: 1.0 }));
const icoBuf = buildMultiSizeIco([
  { size: 16, png: ico16 },
  { size: 32, png: ico32 },
  { size: 48, png: ico48 },
  { size: 256, png: mark256 },
]);
fs.writeFileSync(path.join(publicDir, 'favicon.ico'), icoBuf);
fs.writeFileSync(path.join(process.cwd(), 'src', 'app', 'favicon.ico'), icoBuf);

console.log('Successfully generated vibrant blue-gradient logos, PWA icons, and multi-size favicon.ico!');
console.log('APPLE_TOUCH_ICON_B64_LEN=' + apple180.toString('base64').length);
