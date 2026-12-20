// -----------------------------------------------------------------------------
// Generates cover.png (800×534, the store size): a tropical evening gradient,
// a generic sun behind a rain cloud, falling rain, and three gauge bars (air
// quality, UV, heat). No logo: the Singapore Open Data Licence grants no
// right to trademarks or logos, and the integration must not suggest an
// endorsement (see TODO.md "Decisions"). Colours of its own.
// Plain Node (zlib), no dependency. Run: npm run cover
// -----------------------------------------------------------------------------

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const WIDTH = 800;
const HEIGHT = 534;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, Math.max(0, t))));

const TOP = [18, 46, 78];
const BOTTOM = [32, 120, 128];
const SUN = [255, 196, 72];
const CLOUD = [236, 242, 248];
const SHADE = [196, 210, 224];
const RAIN = [120, 200, 255];
const PANEL = [12, 28, 44];
const GREEN = [96, 210, 140];
const AMBER = [255, 186, 64];
const RED = [240, 96, 80];

function roundedBox(x, y, cx, cy, halfW, halfH, radius) {
  const dx = Math.max(Math.abs(x - cx) - halfW + radius, 0);
  const dy = Math.max(Math.abs(y - cy) - halfH + radius, 0);
  return Math.hypot(dx, dy) - radius;
}

function pixel(x, y) {
  let color = mix(TOP, BOTTOM, y / HEIGHT);
  // The sun and its glow.
  const sun = Math.hypot(x - 330, y - 170);
  if (sun < 140) color = mix(color, SUN, Math.max(0, (140 - sun) / 140) * 0.35);
  if (sun < 80) color = SUN;
  // The cloud: four discs and a flat base.
  const discs = [
    [220, 250, 70],
    [300, 215, 90],
    [390, 240, 75],
    [460, 265, 55],
  ];
  const inCloud =
    discs.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) < r) ||
    roundedBox(x, y, 340, 290, 150, 30, 28) < 0;
  if (inCloud) color = y > 280 ? SHADE : CLOUD;
  // The rain: slanted dashes under the cloud.
  if (!inCloud && y > 320 && y < 470 && x > 190 && x < 500) {
    const u = (x + (y - 320) * 0.35) % 46;
    const v = (y + Math.floor((x + (y - 320) * 0.35) / 46) * 23) % 40;
    if (u < 5 && v < 22) color = RAIN;
  }
  // The panel: three gauges (air, UV, heat).
  if (roundedBox(x, y, 650, 267, 110, 150, 18) < 0) {
    color = PANEL;
    [
      [160, 0.35, GREEN],
      [267, 0.6, AMBER],
      [374, 0.85, RED],
    ].forEach(([cy, level, tone]) => {
      if (roundedBox(x, y, 650, cy, 80, 14, 14) < 0) color = mix(PANEL, [255, 255, 255], 0.12);
      if (roundedBox(x, y, 570 + 80 * level, cy, 80 * level, 14, 14) < 0) color = tone;
    });
  }
  return color;
}
const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
for (let y = 0; y < HEIGHT; y += 1) {
  const row = y * (WIDTH * 3 + 1);
  raw[row] = 0;
  for (let x = 0; x < WIDTH; x += 1) {
    const [r, g, b] = pixel(x, y);
    raw.set([r, g, b], row + 1 + x * 3);
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(WIDTH, 0);
header.writeUInt32BE(HEIGHT, 4);
header[8] = 8; // bit depth
header[9] = 2; // RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(new URL('../cover.png', import.meta.url), png);
console.log(`cover.png: ${WIDTH}×${HEIGHT}, ${png.length} bytes`);
