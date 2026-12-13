'use strict';
/*
 * Prepares the Document A screenshots for the PDF.
 *   node docs/tools/prep-screens.js
 * Reads  docs/1-web/screens/*.png  (the owner's originals, never changed)
 * Writes docs/1-web/img/*.png      (smaller, bottom space trimmed, private parts blurred)
 *
 * Full-window desktop shots (FULL) are scaled to 1600 px wide. The others are
 * cropped to the content column first, so the text stays readable on an A4
 * page (only blank page margins are removed), then scaled to 1400 px wide.
 * Phone shots keep their size.
 * BLUR and CROP use the coordinates of a 2189 px wide view of the original
 * (the view used when the images were checked for privacy).
 */
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const ROOT = path.join(__dirname, '..', '1-web');
const SRC = path.join(ROOT, 'screens');
const OUT = path.join(ROOT, 'img');
const VIEW_W = 2189;
const FULL_W = 1600;
const COLUMN_W = 1400;
const FULL = ['admin-dashboard.png', 'tenant-dashboard.png'];
const COLUMN = [660, 62, 1750]; // left, top (below the top bar), right of the content column
const CROP = { 'admin-create-user-validation.png': [840, 478, 1348, 1204] };

// Email addresses of real people: blurred.
const emailRows = [359, 423, 487, 551, 615, 678, 742].map((y) => [686, y - 13, 960, y + 13]);
const BLUR = {
  'admin-users.png': emailRows,
  'admin-create-user-validation.png': [[686, 330, 960, 490], [686, 490, 854, 760]],
};

function scaleDown(src, w) {
  const f = src.width / w;
  const h = Math.round(src.height / f);
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * f), y1 = Math.max(y0 + 1, Math.floor((y + 1) * f));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * f), x1 = Math.max(x0 + 1, Math.floor((x + 1) * f));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < src.height; yy++) {
        for (let xx = x0; xx < x1 && xx < src.width; xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; n++;
        }
      }
      const o = (y * w + x) * 4;
      out.data[o] = r / n; out.data[o + 1] = g / n; out.data[o + 2] = b / n; out.data[o + 3] = 255;
    }
  }
  return out;
}

// Strong blur: three passes of a wide box blur inside the rectangle.
function blurRect(img, [x0, y0, x1, y1], radius) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
  x1 = Math.min(img.width, Math.round(x1)); y1 = Math.min(img.height, Math.round(y1));
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return;
  for (let pass = 0; pass < 3; pass++) {
    for (const horizontal of [true, false]) {
      const copy = Buffer.from(img.data);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          let r = 0, g = 0, b = 0, n = 0;
          for (let k = -radius; k <= radius; k++) {
            const xx = horizontal ? Math.min(x1 - 1, Math.max(x0, x + k)) : x;
            const yy = horizontal ? y : Math.min(y1 - 1, Math.max(y0, y + k));
            const i = (yy * img.width + xx) * 4;
            r += copy[i]; g += copy[i + 1]; b += copy[i + 2]; n++;
          }
          const o = (y * img.width + x) * 4;
          img.data[o] = r / n; img.data[o + 1] = g / n; img.data[o + 2] = b / n;
        }
      }
    }
  }
}

// Trim empty space at the bottom (the page background below the content).
// The sidebar runs the full height, so only the main area is checked.
function crop(img, [x0, y0, x1, y1]) {
  [x0, y0, x1, y1] = [x0, y0, Math.min(img.width, x1), Math.min(img.height, y1)].map(Math.round);
  const out = new PNG({ width: x1 - x0, height: y1 - y0 });
  for (let y = y0; y < y1; y++) img.data.copy(out.data, (y - y0) * out.width * 4, (y * img.width + x0) * 4, (y * img.width + x1) * 4);
  return out;
}

function trimBottom(img, mainLeft, margin) {
  const bgAt = ((img.height - 1) * img.width + Math.floor(img.width * 0.7)) * 4;
  const bg = [img.data[bgAt], img.data[bgAt + 1], img.data[bgAt + 2]];
  let last = 0;
  for (let y = img.height - 1; y >= 0 && !last; y--) {
    for (let x = mainLeft; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (Math.abs(img.data[i] - bg[0]) + Math.abs(img.data[i + 1] - bg[1]) + Math.abs(img.data[i + 2] - bg[2]) > 24) {
        last = y; break;
      }
    }
  }
  const h = Math.min(img.height, last + margin);
  if (h >= img.height) return img;
  const out = new PNG({ width: img.width, height: h });
  img.data.copy(out.data, 0, 0, h * img.width * 4);
  return out;
}

fs.mkdirSync(OUT, { recursive: true });
for (const name of fs.readdirSync(SRC).filter((f) => f.endsWith('.png')).sort()) {
  const src = PNG.sync.read(fs.readFileSync(path.join(SRC, name)));
  const phone = name.startsWith('phone-');
  let img = src;
  if (!phone) {
    const k = src.width / VIEW_W;
    for (const r of BLUR[name] || []) blurRect(img, r.map((v) => v * k), Math.round(18 * k));
    const full = FULL.includes(name);
    if (!full) img = crop(img, (CROP[name] || [COLUMN[0], COLUMN[1], COLUMN[2], VIEW_W]).map((v) => v * k));
    img = scaleDown(img, Math.min(img.width, full ? FULL_W : COLUMN_W));
    if (!CROP[name]) img = trimBottom(img, full ? Math.round(230 * img.width / VIEW_W) : 0, Math.round(img.width / 60));
  }
  fs.writeFileSync(path.join(OUT, name), PNG.sync.write(img));
  console.log(`${name.padEnd(36)} ${src.width}x${src.height} -> ${img.width}x${img.height}${BLUR[name] ? '  (blurred)' : ''}`);
}
