// Geometría de la red de terminales (sin React ni canvas): dónde va cada nodo, la curva de cada línea,
// las hebras del haz y la distancia de un punto a una línea. Se prueba en tests/terminales-red.test.ts.

import type { NodoRed } from '@shared/redes';

export interface Lienzo {
  ancho: number;
  alto: number;
}

/** Caja de un nodo en píxeles del lienzo (esquina superior izquierda). */
export interface Caja {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Punto {
  x: number;
  y: number;
}

/** Curva de Bézier cúbica. */
export interface Curva {
  p0: Punto;
  c1: Punto;
  c2: Punto;
  p1: Punto;
}

/** Tipo de dato al arrastrar una terminal suelta hasta un hueco de la red. */
export const TIPO_ARRASTRE_SESION = 'application/x-tm-sesion';

/** Alto reservado arriba para el rótulo de cada capa («Capa 1 · 2 terminales»). */
export const ALTO_ROTULO = 56;
const MARGEN = 20;
const HUECO_MIN = 10;
const HUECO_MAX = 36;

const entre = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function capasEnUso(nodos: readonly NodoRed[]): number {
  return nodos.reduce((m, n) => Math.max(m, n.capa + 1), 0);
}

/** Tamaño de los nodos según el sitio que haya y la capa más poblada. */
export function medidaNodo(l: Lienzo, capas: number, maxPorCapa: number): { w: number; h: number } {
  const util = Math.max(0, l.alto - ALTO_ROTULO - MARGEN);
  return {
    w: Math.round(entre((l.ancho - MARGEN * 2) / Math.max(1, capas) * 0.62, 112, 196)),
    h: Math.round(entre(util / Math.max(1, maxPorCapa) - HUECO_MIN, 46, 98)),
  };
}

/** Centro horizontal de cada columna de capa. */
export function centroCapa(capa: number, l: Lienzo, capas: number, w: number): number {
  if (capas <= 1) return l.ancho / 2;
  const izq = MARGEN + w / 2;
  const der = l.ancho - MARGEN - w / 2;
  return izq + ((der - izq) * capa) / (capas - 1);
}

/** Coloca los nodos: por capas de izquierda a derecha, o donde Dani los dejó si los arrastró. */
export function colocar(nodos: readonly NodoRed[], l: Lienzo): Map<string, Caja> {
  const capas = capasEnUso(nodos);
  const porCapa = new Map<number, NodoRed[]>();
  for (const n of nodos) porCapa.set(n.capa, [...(porCapa.get(n.capa) ?? []), n]);
  const maxPorCapa = Math.max(1, ...[...porCapa.values()].map((v) => v.length));
  const { w, h } = medidaNodo(l, capas, maxPorCapa);
  const util = Math.max(h, l.alto - ALTO_ROTULO - MARGEN);
  const cajas = new Map<string, Caja>();
  const dentro = (x: number, y: number): Caja => ({
    x: Math.round(entre(x, 0, Math.max(0, l.ancho - w))),
    y: Math.round(entre(y, 0, Math.max(0, l.alto - h))),
    w,
    h,
  });
  for (const [capa, lista] of porCapa) {
    const cx = centroCapa(capa, l, capas, w);
    const paso = Math.min(h + HUECO_MAX, util / lista.length);
    const arriba = ALTO_ROTULO + (util - paso * lista.length) / 2 + (paso - h) / 2;
    lista.forEach((n, i) => {
      if (n.x !== null && n.y !== null) cajas.set(n.id, dentro(n.x * l.ancho - w / 2, n.y * l.alto - h / 2));
      else cajas.set(n.id, dentro(cx - w / 2, arriba + paso * i));
    });
  }
  return cajas;
}

/** Capa (columna) más cercana a un punto X del lienzo: decide la capa de un nodo al soltarlo. */
export function capaEnX(x: number, l: Lienzo, capas: number): number {
  if (capas <= 1) return 0;
  const { w } = medidaNodo(l, capas, 1);
  let mejor = 0;
  for (let c = 1; c < capas; c++) if (Math.abs(centroCapa(c, l, capas, w) - x) < Math.abs(centroCapa(mejor, l, capas, w) - x)) mejor = c;
  return mejor;
}

/** Curva de un nodo a otro: sale por el lado que mira al destino y entra por el lado que mira al origen. */
export function curvaEntre(a: Caja, b: Caja): Curva {
  const haciaDerecha = b.x + b.w / 2 >= a.x + a.w / 2;
  const solapan = Math.abs(b.x + b.w / 2 - (a.x + a.w / 2)) < (a.w + b.w) / 4;
  const p0 = { x: haciaDerecha || solapan ? a.x + a.w : a.x, y: a.y + a.h / 2 };
  const p1 = { x: solapan ? b.x + b.w : haciaDerecha ? b.x : b.x + b.w, y: b.y + b.h / 2 };
  const tiro = solapan ? Math.max(48, Math.abs(p1.y - p0.y) * 0.5) : Math.max(36, Math.abs(p1.x - p0.x) * 0.5);
  const s0 = haciaDerecha || solapan ? 1 : -1;
  const s1 = solapan ? 1 : haciaDerecha ? -1 : 1;
  return { p0, c1: { x: p0.x + tiro * s0, y: p0.y }, c2: { x: p1.x + tiro * s1, y: p1.y }, p1 };
}

/** Curva hasta un punto suelto (mientras se arrastra una línea nueva). */
export function curvaAPunto(a: Caja, p: Punto): Curva {
  return curvaEntre(a, { x: p.x, y: p.y, w: 0, h: 0 });
}

export function puntoEnCurva(c: Curva, t: number): Punto {
  const u = 1 - t;
  const k0 = u * u * u;
  const k1 = 3 * u * u * t;
  const k2 = 3 * u * t * t;
  const k3 = t * t * t;
  return {
    x: k0 * c.p0.x + k1 * c.c1.x + k2 * c.c2.x + k3 * c.p1.x,
    y: k0 * c.p0.y + k1 * c.c1.y + k2 * c.c2.y + k3 * c.p1.y,
  };
}

/** Distancia (aproximada, por muestreo) de un punto a la curva: para saber si se pulsó una línea. */
export function distanciaACurva(c: Curva, x: number, y: number, muestras = 28): number {
  let min = Infinity;
  let antes = c.p0;
  for (let i = 1; i <= muestras; i++) {
    const p = puntoEnCurva(c, i / muestras);
    const dx = p.x - antes.x;
    const dy = p.y - antes.y;
    const largo = dx * dx + dy * dy;
    const t = largo === 0 ? 0 : entre(((x - antes.x) * dx + (y - antes.y) * dy) / largo, 0, 1);
    min = Math.min(min, Math.hypot(x - (antes.x + dx * t), y - (antes.y + dy * t)));
    antes = p;
  }
  return min;
}

/** Números «al azar» que dependen solo de la semilla: las hebras no cambian entre dibujos. */
function azar(semilla: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < semilla.length; i++) h = Math.imul(h ^ semilla.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Haz de hebras finas alrededor de una línea (el aspecto de la imagen de referencia): mismas puntas,
 * puntos de control algo movidos. La apertura crece con la longitud de la línea.
 */
export function hebrasDe(c: Curva, semilla: string, cuantas: number): Curva[] {
  const r = azar(semilla);
  const largo = Math.hypot(c.p1.x - c.p0.x, c.p1.y - c.p0.y);
  const apertura = entre(largo * 0.16, 10, 46);
  const out: Curva[] = [];
  for (let i = 0; i < cuantas; i++) {
    const d = () => (r() - 0.5) * 2 * apertura;
    out.push({
      p0: c.p0,
      c1: { x: c.c1.x + d() * 0.7, y: c.c1.y + d() },
      c2: { x: c.c2.x + d() * 0.7, y: c.c2.y + d() },
      p1: c.p1,
    });
  }
  return out;
}

// ---------- Mensajes del equipo (paso 8) ----------

/** Lo que dura iluminada una línea después de pasar un mensaje. */
export const DESTELLO_MS = 3000;

/** Líneas «de>a» (ids de nodo) por las que ha pasado un mensaje hace menos de `ms`. */
export function destellos(mensajes: readonly { de: string; a: string; at: string }[], ahora: number, ms: number): Set<string> {
  const out = new Set<string>();
  for (const m of mensajes) {
    const t = Date.parse(m.at);
    if (Number.isFinite(t) && ahora - t < ms && ahora - t > -ms) out.add(`${m.de}>${m.a}`);
  }
  return out;
}
