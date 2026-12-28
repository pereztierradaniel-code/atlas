// OJO (2026-12-04): dibuja el icono ANTIGUO; ejecutarlo sobrescribe el logo actual de public/icons/.
// Genera los iconos PNG de la PWA sin dependencias (rasterizado propio + zlib).
// Uso: node scripts/generate-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const STOPS = [
  [0, [0x65, 0xa7, 0xff]],
  [0.55, [0xa1, 0x8b, 0xff]],
  [1, [0x54, 0xd9, 0xf5]],
];
const DARK = [0x0b, 0x10, 0x20];

function gradient(t) {
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i];
    const [t0, c0] = STOPS[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
    }
  }
  return STOPS[STOPS.length - 1][1];
}

/** Cobertura (0-1) con supermuestreo 4x4 para bordes suaves. */
function coverage(fn, x, y) {
  let n = 0;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) n += fn(x + (i + 0.5) / 4, y + (j + 0.5) / 4) ? 1 : 0;
  return n / 16;
}

function render(size, { maskable }) {
  const px = Buffer.alloc(size * size * 4);
  const r = maskable ? 0 : size * 0.22; // radio de esquina
  const c = size / 2;
  // Anillo de progreso (75 %) centrado, dentro de la zona segura de los iconos adaptables.
  const outer = size * (maskable ? 0.26 : 0.3);
  const inner = outer * 0.68;
  const inShape = (x, y) => {
    if (maskable) return true;
    const dx = Math.max(r - x, 0, x - (size - r));
    const dy = Math.max(r - y, 0, y - (size - r));
    return dx * dx + dy * dy <= r * r;
  };
  const inRing = (x, y) => {
    const d = Math.hypot(x - c, y - c);
    if (d > outer || d < inner) return false;
    const ang = (Math.atan2(x - c, -(y - c)) + 2 * Math.PI) % (2 * Math.PI);
    return ang <= 1.5 * Math.PI;
  };
  const inTrack = (x, y) => {
    const d = Math.hypot(x - c, y - c);
    return d <= outer && d >= inner;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const shape = coverage(inShape, x, y);
      const ring = coverage(inRing, x, y);
      const track = coverage(inTrack, x, y);
      const bg = gradient((x + y) / (2 * size));
      // Pista oscura translucida + arco oscuro opaco sobre el degradado.
      const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
      let col = mix(bg, DARK, track * 0.28);
      col = mix(col, DARK, ring * 0.92);
      const i = (y * size + x) * 4;
      px[i] = col[0];
      px[i + 1] = col[1];
      px[i + 2] = col[2];
      px[i + 3] = Math.round(255 * shape);
    }
  }
  return png(size, px);
}

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
const out = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
];
for (const [name, size, maskable] of out) {
  writeFileSync(`public/icons/${name}`, render(size, { maskable }));
  console.log('generado', name);
}
