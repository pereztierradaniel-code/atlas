// Decorado del piso «Estudio de vídeo», sacado del boceto que aprobó Dani (videos-redes/docs/boceto-piso).
// Es un dibujo fijo en SVG; las seis personitas van encima, cada una en su sitio (PlanoEstudio.tsx).

import p1 from './p1.jpg';
import p2 from './p2.jpg';
import p3 from './p3.jpg';

export interface Sitio {
  id: string;
  x: number;
  y: number;
  pose: 'pie' | 'sentado';
}

const X = (x: number, y: number) => (x - y) * 30, Y = (x: number, y: number, z = 0) => (x + y) * 15 - z * 30;
/** Color de arriba, del frente y del lado de una caja. */
type Tonos = [string, string, string];
type P = [number, number, number?];
const pts = (...p: P[]) => p.map(([x, y, z = 0]) => `${X(x, y).toFixed(1)},${Y(x, y, z).toFixed(1)}`).join(' ');
const pol = (f: string, p: P[], ex = '') => `<polygon points="${pts(...p)}" fill="${f}" ${ex}/>`;
/** Caja: arriba, frente (y+) y lado (x+). */
const caja = (x: number, y: number, z: number, w: number, d: number, h: number, c: Tonos, ex = '') =>
  pol(c[0], [[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], ex) + pol(c[1], [[x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]], ex) + pol(c[2], [[x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]], ex);
const MUEBLE: Tonos = ['#1e3763', '#162b51', '#0f2040'], CLARO: Tonos = ['#2c4d85', '#203c6c', '#182e56'], SILLA: Tonos = ['#3a5088', '#2b3e6b', '#203055'], NEGRO: Tonos = ['#1a2234', '#111827', '#0b1120'];
/** Plano en la pared del fondo (y fija) o izquierda (x fija), con dibujo 100×100 dentro. */
const pared = (lado: 'fondo' | 'izq', a: number, z: number, w: number, h: number, dentro: string) => {
  const [x, y] = lado === 'fondo' ? [a, 0.03] : [0.03, a + w];
  const m = lado === 'fondo' ? [w * 0.3, w * 0.15] : [w * 0.3, -w * 0.15];
  return `<g transform="matrix(${m[0]} ${m[1]} 0 ${h * 0.3} ${X(x, y)} ${Y(x, y, z + h)})">${dentro}</g>`;
};
const FOTOS: Record<string, string> = { 'p1.jpg': p1, 'p2.jpg': p2, 'p3.jpg': p3 };
const img = (n: string) => FOTOS[n] ?? '';
const poster = (n: string) => `<rect width="100" height="100" fill="#050a14"/><image href="${img(n)}" x="5" y="3" width="90" height="94" preserveAspectRatio="xMidYMid slice"/>`;
/** Marca el sitio de una personita dentro del dibujo: ahí se corta y la pinta React. */
const persona = (x: number, y: number, id: string, pose: Sitio['pose'], z = 0) => `\u0001${JSON.stringify({ id, x: X(x, y), y: Y(x, y, z), pose })}\u0001`;
const mesa = (x: number, y: number, w: number, d: number) => caja(x + .08, y + .08, 0, .12, d - .16, .68, MUEBLE) + caja(x + w - .2, y + .08, 0, .12, d - .16, .68, MUEBLE) + caja(x, y, .68, w, d, .09, CLARO);
/** Pantalla de pie mirando al frente (y+). */
const pantalla = (x: number, y: number, z: number, w: number, h: number, dentro: string) =>
  caja(x + w / 2 - .1, y, z, .2, .1, .18, NEGRO) + caja(x, y, z + .18, w, .07, h, NEGRO) + `<g transform="matrix(${w * .3} ${w * .15} 0 ${h * .3} ${X(x, y + .07)} ${Y(x, y + .07, z + .18 + h)})"><rect x="4" y="5" width="92" height="90" fill="#0b2a4a"/>${dentro}</g>`;
const silla = (x: number, y: number) => caja(x - .28, y - .28, .32, .56, .56, .1, SILLA) + caja(x - .05, y - .05, 0, .1, .1, .32, NEGRO);
const foco = (x: number, y: number, h: number, c: string) => `<path d="M ${X(x, y) - 9} ${Y(x, y) + 3} L ${X(x, y)} ${Y(x, y, .5)} L ${X(x, y) + 9} ${Y(x, y) + 3} M ${X(x, y)} ${Y(x, y)} V ${Y(x, y, h)}" stroke="#475569" stroke-width="2" fill="none"/>` + caja(x - .25, y - .1, h, .5, .22, .5, NEGRO) + pol(c, [[x - .2, y + .13, h + .06], [x + .2, y + .13, h + .06], [x + .2, y + .13, h + .44], [x - .2, y + .13, h + .44]], 'filter="url(#ev-luz)"');
const charco = (x: number, y: number, r: number, c: string, o = .35) => `<ellipse cx="${X(x, y)}" cy="${Y(x, y)}" rx="${r * 42}" ry="${r * 21}" fill="${c}" opacity="${o}" filter="url(#ev-dif)"/>`;
const ALTOS = [30, 52, 24, 62, 44];
const barras = (c: string[]) => c.map((k, i) => `<rect x="${12 + i * 16}" y="${80 - (ALTOS[i] ?? 0)}" width="10" height="${ALTOS[i] ?? 0}" fill="${k}"/>`).join('');

const W = 14, D = 10, H = 3.1, AZ = '#38bdf8', VE = '#5eead4', AM = '#fbbf24';
let s = '';
s += pol('#07101f', [[W, 0], [W, D], [W, D, -.35], [W, 0, -.35]]) + pol('#0a1528', [[0, D], [W, D], [W, D, -.35], [0, D, -.35]]);
s += pol('#0c1830', [[0, 0], [W, 0], [W, D], [0, D]]);
for (let i = 1; i < W; i++) s += `<polyline points="${pts([i, 0], [i, D])}" stroke="#13233f" stroke-width=".8"/>`;
for (let i = 1; i < D; i++) s += `<polyline points="${pts([0, i], [W, i])}" stroke="#13233f" stroke-width=".8"/>`;
s += pol('#101f3b', [[0, 0], [W, 0], [W, 0, H], [0, 0, H]]) + pol('#0d1a33', [[0, 0], [0, D], [0, D, H], [0, 0, H]]);
// tiras de luz de color
s += `<polyline points="${pts([0, D, H - .06], [0, 0, H - .06], [W, 0, H - .06])}" stroke="#c084fc" stroke-width="3" fill="none" filter="url(#ev-luz)"/>`;
s += charco(2.3, 2.4, 2, '#c084fc', .16) + charco(7, 2.2, 2, AZ, .16) + charco(11.4, 2.6, 2.2, VE, .13);
// pared izquierda: rótulo y pósteres
s += pared('izq', 6.3, 1.5, 3.2, 1.1, `<text x="50" y="66" font-size="30" text-anchor="middle" textLength="92" lengthAdjust="spacingAndGlyphs" fill="#fecdd3" font-weight="700" paint-order="stroke" stroke="#e11d48" stroke-width="3">CANAL DEMO</text>`);
s += pared('izq', 4.7, .95, 1.05, 1.75, poster('p1.jpg')) + pared('izq', 3.3, .95, 1.05, 1.75, poster('p2.jpg')) + pared('izq', 1.9, .95, 1.05, 1.75, poster('p3.jpg'));
// pared del fondo: plan semanal
s += pared('fondo', .7, 1.35, 3, 1.35, `<rect width="100" height="100" rx="2" fill="#e8eef6"/><text x="5" y="14" font-size="10" fill="#1e293b" font-weight="700">SEMANA</text>` + [0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="${4 + i * 13.4}" y="24" width="11.6" height="66" rx="1.5" fill="#cbd5e1"/><rect x="${5.4 + i * 13.4}" y="${30 + (i % 3) * 14}" width="8.8" height="22" rx="1" fill="${i % 4 === 3 ? '#f59e0b' : ['#7c3aed', '#0ea5e9', '#e11d48'][i % 3]}"/>`).join(''));
// pared de virales
for (let i = 0; i < 6; i++) s += pared('fondo', 5 + (i % 3) * 1.35, 1.95 - Math.floor(i / 3) * .98, 1.25, .9, `<rect width="100" height="100" fill="#050a14"/><rect x="4" y="5" width="92" height="90" fill="${['#0b2a4a', '#3b0f2b', '#0f3d35', '#3a2a08', '#1f1650', '#0b2a4a'][i]}"/>` + (i === 1 ? `<text x="50" y="66" font-size="44" font-weight="700" text-anchor="middle" fill="#fda4af">×5</text>` : i === 3 ? `<path d="M10 80 L30 60 L48 66 L70 30 L90 16" stroke="${AM}" stroke-width="5" fill="none"/>` : i === 5 ? `<path d="M40 28 L70 50 L40 72 Z" fill="#e6f0ff"/>` : barras(Array(5).fill([AZ, '', VE, '', '#c4b5fd'][i] || AZ))));
// ganchos del guionista
[['#fde68a', '1'], ['#a7f3d0', '2'], ['#fecdd3', '3'], ['#bfdbfe', '4']].forEach(([c, n], i) => s += pared('fondo', 9.7 + (i % 2) * .85, 1.95 - Math.floor(i / 2) * .8, .7, .66, `<rect width="100" height="100" fill="${c}"/><text x="50" y="52" font-size="40" font-weight="700" text-anchor="middle" fill="#1e293b">${n}</text><path d="M16 68H84M16 82H62" stroke="#1e293b88" stroke-width="6"/>`));
s += pared('fondo', 11.7, .4, 1.9, 2.2, `<rect width="100" height="100" fill="#0f2040"/>` + [0, 1, 2, 3].map((f) => `<rect x="4" y="${22 + f * 24}" width="92" height="2.5" fill="#2c4d85"/>` + [0, 1, 2, 3, 4, 5, 6, 7].map((k) => `<rect x="${7 + k * 10.6}" y="${22 + f * 24 - 13 - (k * 7 + f * 5) % 6}" width="7.5" height="${13 + (k * 7 + f * 5) % 6}" fill="${['#b45309', '#0e7490', '#7c3aed', '#be123c', '#15803d'][(k + f * 2) % 5]}"/>`).join('')).join(''));

// fila del fondo: dirección, cazatendencias, guion (sentados detrás de la mesa, mirando al frente)
s += silla(2.3, 1.35) + persona(2.3, 1.42, 'coordinador', 'sentado', .1) + mesa(1.1, 1.75, 2.5, .95) + caja(1.35, 2.0, .77, .55, .07, .42, NEGRO) + caja(2.9, 2.0, .77, .55, .07, .42, NEGRO) + caja(2.15, 2.25, .77, .4, .28, .03, ['#f1f5f9', '#cbd5e1', '#94a3b8']);
s += persona(6.95, 1.7, 'cazatendencias', 'pie');
s += silla(10.7, 1.5) + persona(10.7, 1.55, 'guion', 'sentado', .1) + mesa(9.6, 1.9, 2.3, .95) + caja(9.85, 2.15, .77, .5, .4, .2, ['#be123c', '#9f1239', '#881337']) + caja(11.2, 2.2, .77, .4, .45, .12, ['#f8fafc', '#cbd5e1', '#94a3b8']) + caja(9.98, 2.12, .97, .26, .04, .22, ['#f8fafc', '#e2e8f0', '#cbd5e1']);

// plató (izquierda)
s += pol('#14532d', [[.5, 4.2], [4.6, 4.2], [4.6, 7.6], [.5, 7.6]]) + pol('#16a34a', [[.5, 4.2, 0], [4.6, 4.2, 0], [4.6, 4.2, 2.1], [.5, 4.2, 2.1]], 'opacity=".9"') + pol('#22c55e', [[.5, 4.2], [4.6, 4.2], [4.6, 4.75], [.5, 4.75]], 'opacity=".5"');
s += charco(2.4, 5.9, 1.5, '#fef3c7', .3);
s += caja(1.75, 5.2, 0, 1.3, .9, .16, CLARO);
{ const x = X(2.4, 5.65), y = Y(2.4, 5.65, .16); s += `<g transform="translate(${x} ${y}) scale(1.35)"><rect x="-6" y="-15" width="5" height="15" rx="2.4" fill="#2f5d9a"/><rect x="1" y="-15" width="5" height="15" rx="2.4" fill="#2a5289"/><path d="M-9 -34 Q0 -39 9 -34 L10 -14 H-10 Z" fill="#c48a1c"/><path d="M0 -36 V-14" stroke="#e2e8f0" stroke-width="1.2" stroke-dasharray="1.4 1"/><path d="M-8 -33 Q-15 -26 -12 -15 M8 -33 Q15 -26 12 -15" stroke="#c48a1c" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M-6 -36 Q0 -50 6 -36 Z" fill="#a87413"/><ellipse cx="0" cy="-39" rx="3.6" ry="4.4" fill="#090d16"/></g>`; }
s += foco(.95, 6.6, 1.7, '#fde68a') + foco(4.35, 5.1, 1.7, '#a5b4fc');
{ const x = X(3.35, 7.1), y = Y(3.35, 7.1); s += `<g transform="translate(${x} ${y})"><path d="M-10 4 L0 -30 L10 4 M0 -30 V6" stroke="#64748b" stroke-width="2.2" fill="none"/><rect x="-13" y="-46" width="24" height="16" rx="2.5" fill="#1e293b" stroke="#475569"/><path d="M-13 -42 L-22 -46 V-32 L-13 -34 Z" fill="#334155"/><circle cx="6" cy="-42" r="2" fill="#ef4444" filter="url(#ev-luz)"/></g>`; }
s += persona(1.5, 8.5, 'arte', 'pie');

// cabina de voz (centro-derecha): cristal
const cx0 = 6.6, cy0 = 4.6, cw = 3, cd = 2.5, ch = 2.35;
s += pol('#1b1338', [[cx0, cy0], [cx0 + cw, cy0], [cx0 + cw, cy0 + cd], [cx0, cy0 + cd]]) + pol('#2a1b52', [[cx0, cy0], [cx0 + cw, cy0], [cx0 + cw, cy0, ch], [cx0, cy0, ch]]) + pol('#23164a', [[cx0, cy0], [cx0, cy0 + cd], [cx0, cy0 + cd, ch], [cx0, cy0, ch]]);
for (let i = 0; i < 8; i++) for (let j = 0; j < 6; j++) if ((i + j) % 2) { const a = cx0 + i * cw / 8, z = j * ch / 6; s += pol('#3b2873', [[a, cy0, z], [a + cw / 8, cy0, z], [a + cw / 8, cy0, z + ch / 6], [a, cy0, z + ch / 6]]); }
s += charco(cx0 + 1.5, cy0 + 1.4, 1, '#c084fc', .3);
s += silla(8.05, 5.55) + persona(8.05, 5.62, 'sonido', 'sentado', .1) + mesa(7.1, 5.95, 2, .75) + caja(7.35, 6.15, .77, 1.45, .4, .08, ['#334155', '#1e293b', '#0f172a']) + [0, 1, 2, 3, 4, 5].map((i) => `<circle cx="${X(7.5 + i * .22, 6.35)}" cy="${Y(7.5 + i * .22, 6.35, .86)}" r="1.7" fill="${[VE, AM, '#fb7185', VE, AZ, AM][i]}"/>`).join('');
{ const x = X(9.0, 6.1), y = Y(9.0, 6.1, .77); s += `<path d="M${x} ${y} V${y - 20} L${x - 8} ${y - 25}" stroke="#94a3b8" stroke-width="2" fill="none"/><rect x="${x - 13}" y="${y - 31}" width="7" height="12" rx="3.5" fill="#e2e8f0" stroke="#64748b"/>`; }
s += pol('#7dd3fc', [[cx0, cy0 + cd, 0], [cx0 + cw, cy0 + cd, 0], [cx0 + cw, cy0 + cd, ch], [cx0, cy0 + cd, ch]], 'opacity=".1" stroke="#7dd3fc" stroke-width="2"') + pol('#7dd3fc', [[cx0 + cw, cy0, 0], [cx0 + cw, cy0 + cd, 0], [cx0 + cw, cy0 + cd, ch], [cx0 + cw, cy0, ch]], 'opacity=".12" stroke="#7dd3fc" stroke-width="2"');
s += `<polyline points="${pts([cx0, cy0 + cd, ch], [cx0 + cw, cy0 + cd, ch], [cx0 + cw, cy0, ch])}" stroke="#7dd3fc" stroke-width="1.6" fill="none"/>`;
s += `<g class="ev-grabando" transform="matrix(.3 .15 0 .3 ${X(cx0 + .25, cy0 + cd)} ${Y(cx0 + .25, cy0 + cd, ch - .15)})"><rect width="120" height="34" rx="5" fill="#7f1d1d"/><text x="60" y="25" font-size="22" text-anchor="middle" fill="#fecaca" font-weight="700" filter="url(#ev-luz)">GRABANDO</text></g>`;

// comunidad (derecha)
s += charco(12, 6.6, 1.6, '#f472b6', .18);
s += caja(11, 5.3, 0, 2.4, .35, .95, ['#9d3b6b', '#83305a', '#6b2649']) + caja(11, 5.6, 0, 2.4, .75, .42, ['#b9487f', '#9d3b6b', '#83305a']);
s += persona(12.1, 6.35, 'comunidad', 'sentado', .25);
s += caja(11.3, 7.3, 0, 1.7, .8, .4, CLARO) + ['#ef4444', '#e879f9', '#22d3ee'].map((c, i) => caja(11.45 + i * .5, 7.5, .4, .34, .08, .6, NEGRO) + `<g transform="matrix(${.34 * .3} ${.34 * .15} 0 ${.6 * .3} ${X(11.45 + i * .5, 7.58)} ${Y(11.45 + i * .5, 7.58, 1)})"><rect x="8" y="5" width="84" height="90" fill="${c}"/><path d="M36 32 L72 50 L36 68 Z" fill="#fff"/></g>`).join('');
// revisión: donde Dani aprueba
s += caja(5.7, 8.35, 0, 2.6, .5, .9, MUEBLE) + pantalla(5.95, 8.45, .9, 2.1, 1.15, `<image href="${img('p2.jpg')}" x="8" y="10" width="30" height="80" preserveAspectRatio="xMidYMid slice"/><rect x="44" y="16" width="48" height="8" fill="#e6f0ff"/><rect x="44" y="32" width="38" height="6" fill="#7dd3fc88"/><rect x="44" y="62" width="48" height="20" rx="4" fill="#c6f432"/><text x="68" y="76" font-size="11" text-anchor="middle" textLength="40" lengthAdjust="spacingAndGlyphs" fill="#111" font-weight="700">APROBAR</text>`);
const planta = (x: number, y: number) => { const a = X(x, y), b = Y(x, y); return caja(x - .22, y - .22, 0, .44, .44, .4, ['#40506e', '#303e5a', '#252f47']) + `<g fill="#178f7f"><ellipse cx="${a - 7}" cy="${b - 24}" rx="6" ry="13" transform="rotate(-26 ${a - 7} ${b - 24})"/><ellipse cx="${a + 7}" cy="${b - 24}" rx="6" ry="13" fill="#1aa391" transform="rotate(26 ${a + 7} ${b - 24})"/><ellipse cx="${a}" cy="${b - 32}" rx="5.5" ry="14" fill="#2dd4bf"/></g>`; };
s += planta(13.4, .8) + planta(.6, 9.3) + planta(13.3, 9.2);

/** El dibujo por capas, de atrás hacia delante: trozos de SVG (texto) y sitios de personitas. */
export const CAPAS: (string | Sitio)[] = s
  .split('\u0001')
  .filter(Boolean)
  .map((t) => (t.startsWith('{') ? (JSON.parse(t) as Sitio) : t));
