import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.join(process.cwd(), 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

// Minimal 5x7 bitmap font for "2", "6", "3"
const GLYPHS = {
  '2': [
    '01110',
    '10001',
    '00001',
    '00110',
    '01000',
    '10000',
    '11111',
  ],
  '6': [
    '01110',
    '10000',
    '10000',
    '11110',
    '10001',
    '10001',
    '01110',
  ],
  '3': [
    '11110',
    '00001',
    '00001',
    '01110',
    '00001',
    '00001',
    '11110',
  ],
};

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

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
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

function renderIcon(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = maskable ? size * 0.08 : 0;
  const radius = maskable ? 0 : size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      let alpha = 255;

      if (!maskable && radius > 0) {
        const cx = Math.min(Math.max(x, radius), size - 1 - radius);
        const cy = Math.min(Math.max(y, radius), size - 1 - radius);
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > radius + 0.5) alpha = 0;
        else if (dist > radius - 0.5) alpha = Math.round(255 * (radius + 0.5 - dist));
      }

      // Rich navy-to-indigo/blue diagonal gradient matching 263smartbooks branding
      const t = (x + y) / (2 * size);
      let r = Math.round(15 + t * (37 - 15));
      let g = Math.round(23 + t * (99 - 23));
      let b = Math.round(42 + t * (235 - 42));

      // Subtle inner card highlight
      const innerLeft = pad + size * 0.1;
      const innerRight = size - pad - size * 0.1;
      const innerTop = pad + size * 0.1;
      const innerBottom = size - pad - size * 0.1;
      const innerRad = size * 0.16;

      if (x >= innerLeft && x <= innerRight && y >= innerTop && y <= innerBottom) {
        const icx = Math.min(Math.max(x, innerLeft + innerRad), innerRight - innerRad);
        const icy = Math.min(Math.max(y, innerTop + innerRad), innerBottom - innerRad);
        const idist = Math.sqrt((x - icx) ** 2 + (y - icy) ** 2);
        if (idist <= innerRad) {
          const it = (x - innerLeft) / (innerRight - innerLeft);
          r = Math.round(37 + it * (79 - 37));
          g = Math.round(99 + it * (70 - 99));
          b = Math.round(235 + it * (229 - 235));
        }
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = alpha;
    }
  }

  // Draw crisp "263" centered white glyph text
  const chars = ['2', '6', '3'];
  const glyphW = 5;
  const glyphH = 7;
  const spacing = 1.5;
  const totalCols = chars.length * glyphW + (chars.length - 1) * spacing;
  const targetWidth = size * (maskable ? 0.5 : 0.58);
  const scale = targetWidth / totalCols;
  const startX = (size - totalCols * scale) / 2;
  const startY = (size - glyphH * scale) / 2 - size * 0.03;

  chars.forEach((ch, ci) => {
    const bmp = GLYPHS[ch];
    const ox = startX + ci * (glyphW + spacing) * scale;
    for (let row = 0; row < glyphH; row++) {
      for (let col = 0; col < glyphW; col++) {
        if (bmp[row][col] !== '1') continue;
        const x0 = Math.floor(ox + col * scale);
        const x1 = Math.ceil(ox + (col + 1) * scale);
        const y0 = Math.floor(startY + row * scale);
        const y1 = Math.ceil(startY + (row + 1) * scale);
        for (let py = y0; py < y1; py++) {
          for (let px = x0; px < x1; px++) {
            if (px < 0 || px >= size || py < 0 || py >= size) continue;
            const idx = (py * size + px) * 4;
            if (buf[idx + 3] > 0) {
              buf[idx] = 255;
              buf[idx + 1] = 255;
              buf[idx + 2] = 255;
            }
          }
        }
      }
    }
  });

  // Pink accent underline bar beneath "263"
  const barY0 = Math.floor(startY + (glyphH + 1.2) * scale);
  const barY1 = Math.ceil(barY0 + Math.max(3, size * 0.035));
  const barX0 = Math.floor(startX);
  const barX1 = Math.ceil(startX + totalCols * scale);
  for (let py = barY0; py < barY1; py++) {
    for (let px = barX0; px < barX1; px++) {
      if (px < 0 || px >= size || py < 0 || py >= size) continue;
      const idx = (py * size + px) * 4;
      if (buf[idx + 3] > 0) {
        buf[idx] = 236; // #EC008C accent
        buf[idx + 1] = 0;
        buf[idx + 2] = 140;
      }
    }
  }

  return encodePng(size, size, buf);
}

fs.writeFileSync(path.join(outDir, 'icon-192.png'), renderIcon(192, false));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), renderIcon(512, false));
fs.writeFileSync(path.join(outDir, 'icon-maskable-512.png'), renderIcon(512, true));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), renderIcon(180, true));
fs.writeFileSync(path.join(process.cwd(), 'src', 'app', 'icon.png'), renderIcon(64, false));

console.log('Generated PNG icons cleanly in public/icons/ and src/app/icon.png');
