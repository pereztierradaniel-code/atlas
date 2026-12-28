// Caminos por la planta (fase 6, parte 4). Sin React: se puede probar.
// El suelo se trocea en celdas pequeñas; los muros (salvo las puertas) y los muebles bloquean celdas.
// Un camino es la ruta más corta entre celdas libres (A*), alisada para que no vaya a saltitos.

import type { RoomId } from '@shared/oficina';
import { FLOOR, MUEBLES, PASILLO, ROOMS, type Lado, type Pt, type Room } from './plano';

/** Lado de una celda, en casillas. */
export const CELDA = 0.25;
/** Distancia mínima del centro de una celda a un muro y a un mueble para poder pisarla. */
const MARGEN_MURO = 0.15;
const MARGEN_MUEBLE = 0.2;
/** Lo que se estrecha el hueco de una puerta por cada jamba. */
const JAMBA = 0.1;

const COLS = Math.round(FLOOR.w / CELDA);
const FILAS = Math.round(FLOOR.d / CELDA);
const LADOS: Lado[] = ['norte', 'sur', 'este', 'oeste'];

/** Por donde entra y sale la gente de paso: el fondo del pasillo que hay entre el centro de control y la sala de reuniones. */
export const ENTRADA: Pt = { x: 5.5, y: 0.6 };

const centro = (i: number): Pt => ({ x: ((i % COLS) + 0.5) * CELDA, y: (Math.floor(i / COLS) + 0.5) * CELDA });
const enPiso = (p: Pt) => p.x >= 0 && p.y >= 0 && p.x < FLOOR.w && p.y < FLOOR.d;
const celda = (p: Pt) => Math.min(FILAS - 1, Math.max(0, Math.floor(p.y / CELDA))) * COLS + Math.min(COLS - 1, Math.max(0, Math.floor(p.x / CELDA)));
const distancia = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Sala en la que está un punto, o null si está en el pasillo. */
export function zonaDe(p: Pt): RoomId | null {
  return ROOMS.find((r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.d)?.id ?? null;
}

function cercaDeMuro(r: Room, p: Pt): boolean {
  for (const lado of LADOS) {
    const horizontal = lado === 'norte' || lado === 'sur';
    const linea = lado === 'norte' ? r.y : lado === 'sur' ? r.y + r.d : lado === 'oeste' ? r.x : r.x + r.w;
    if (Math.abs((horizontal ? p.y : p.x) - linea) >= MARGEN_MURO) continue;
    const t = horizontal ? p.x : p.y;
    const [a, b] = horizontal ? [r.x, r.x + r.w] : [r.y, r.y + r.d];
    if (t < a - MARGEN_MURO || t > b + MARGEN_MURO) continue;
    if (r.puertas.some((d) => d.lado === lado && t >= d.desde + JAMBA && t <= d.hasta - JAMBA)) continue;
    return true;
  }
  return false;
}

let rejilla: Uint8Array | null = null;

/** 1 = celda que no se puede pisar. Se calcula una vez. */
function bloqueadas(): Uint8Array {
  if (rejilla) return rejilla;
  const g = new Uint8Array(COLS * FILAS);
  const muebles = [...Object.values(MUEBLES).flat(), ...PASILLO];
  for (let i = 0; i < g.length; i++) {
    const p = centro(i);
    const enMueble = muebles.some((m) => p.x > m.x - MARGEN_MUEBLE && p.x < m.x + m.w + MARGEN_MUEBLE && p.y > m.y - MARGEN_MUEBLE && p.y < m.y + m.d + MARGEN_MUEBLE);
    if (enMueble || ROOMS.some((r) => cercaDeMuro(r, p))) g[i] = 1;
  }
  rejilla = g;
  return g;
}

/** ¿Se puede pisar este punto? */
export function libre(p: Pt): boolean {
  return enPiso(p) && bloqueadas()[celda(p)] === 0;
}

/** Celda libre más cercana a un punto, sin salir de su sala (un asiento puede caer dentro de un mueble, como el banco). */
function celdaLibre(p: Pt): number | null {
  if (libre(p)) return celda(p);
  const g = bloqueadas();
  const zona = zonaDe(p);
  let mejor: number | null = null;
  let menor = Infinity;
  for (let i = 0; i < g.length; i++) {
    if (g[i]) continue;
    const c = centro(i);
    const d = distancia(c, p);
    if (d < menor && zonaDe(c) === zona) {
      menor = d;
      mejor = i;
    }
  }
  return mejor;
}

const VECINOS: [dc: number, df: number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/** A* entre dos celdas libres. Devuelve las celdas del camino o null si no hay paso. */
function buscar(a: number, b: number): number[] | null {
  const g = bloqueadas();
  const coste = new Float32Array(g.length).fill(Infinity);
  const viene = new Int32Array(g.length).fill(-1);
  const cerrada = new Uint8Array(g.length);
  const bc = b % COLS;
  const bf = Math.floor(b / COLS);
  const falta = (i: number) => {
    const dc = Math.abs((i % COLS) - bc);
    const df = Math.abs(Math.floor(i / COLS) - bf);
    return Math.max(dc, df) + (Math.SQRT2 - 1) * Math.min(dc, df);
  };
  // Montículo mínimo de [prioridad, celda].
  const cola: [number, number][] = [];
  const meter = (f: number, i: number) => {
    cola.push([f, i]);
    let k = cola.length - 1;
    while (k > 0) {
      const padre = (k - 1) >> 1;
      if (cola[padre]![0] <= cola[k]![0]) break;
      [cola[padre], cola[k]] = [cola[k]!, cola[padre]!];
      k = padre;
    }
  };
  const sacar = (): number => {
    const top = cola[0]![1];
    const ultimo = cola.pop()!;
    if (cola.length) {
      cola[0] = ultimo;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < cola.length && cola[l]![0] < cola[m]![0]) m = l;
        if (r < cola.length && cola[r]![0] < cola[m]![0]) m = r;
        if (m === k) break;
        [cola[m], cola[k]] = [cola[k]!, cola[m]!];
        k = m;
      }
    }
    return top;
  };

  coste[a] = 0;
  meter(falta(a), a);
  while (cola.length) {
    const i = sacar();
    if (i === b) break;
    if (cerrada[i]) continue;
    cerrada[i] = 1;
    const c = i % COLS;
    const f = Math.floor(i / COLS);
    for (const [dc, df] of VECINOS) {
      const nc = c + dc;
      const nf = f + df;
      if (nc < 0 || nf < 0 || nc >= COLS || nf >= FILAS) continue;
      const n = nf * COLS + nc;
      if (g[n] || cerrada[n]) continue;
      // En diagonal no se recortan esquinas.
      if (dc && df && (g[f * COLS + nc] || g[nf * COLS + c])) continue;
      const nuevo = coste[i]! + (dc && df ? Math.SQRT2 : 1);
      if (nuevo < coste[n]!) {
        coste[n] = nuevo;
        viene[n] = i;
        meter(nuevo + falta(n), n);
      }
    }
  }
  if (a !== b && viene[b] === -1) return null;
  const out = [b];
  while (out[0] !== a) out.unshift(viene[out[0]!]!);
  return out;
}

/** ¿Se puede ir en línea recta de `a` a `b` pisando solo celdas libres? */
function seVe(a: Pt, b: Pt): boolean {
  const n = Math.max(1, Math.ceil(distancia(a, b) / 0.08));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    if (!libre({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) return false;
  }
  return true;
}

/** Quita los puntos intermedios que sobran: de cada punto se va directo al más lejano que se ve. */
function alisar(p: Pt[]): Pt[] {
  const out = [p[0]!];
  let i = 0;
  while (i < p.length - 1) {
    let j = p.length - 1;
    while (j > i + 1 && !seVe(p[i]!, p[j]!)) j--;
    out.push(p[j]!);
    i = j;
  }
  return out;
}

const cache = new Map<string, Pt[]>();

/**
 * Camino andando de un punto a otro: sale por la puerta de la sala, va por el pasillo y entra por la puerta de destino,
 * rodeando los muebles. Incluye los dos extremos. Si no hubiera paso, va en línea recta (mejor eso que quedarse clavado).
 */
export function ruta(de: Pt, a_: Pt): Pt[] {
  // Copias limpias: los sitios traen más datos (la postura) que no pintan nada en un camino.
  const desde: Pt = { x: de.x, y: de.y };
  const hasta: Pt = { x: a_.x, y: a_.y };
  const clave = `${desde.x.toFixed(2)},${desde.y.toFixed(2)}>${hasta.x.toFixed(2)},${hasta.y.toFixed(2)}`;
  const guardada = cache.get(clave);
  if (guardada) return guardada;

  let out: Pt[] = [desde, hasta];
  const a = celdaLibre(desde);
  const b = celdaLibre(hasta);
  const celdas = a !== null && b !== null ? buscar(a, b) : null;
  if (celdas) {
    const p0 = libre(desde) ? desde : centro(a!);
    const p1 = libre(hasta) ? hasta : centro(b!);
    const suave = alisar([p0, ...celdas.slice(1, -1).map(centro), p1]);
    out = [desde, ...suave, hasta].filter((p, i, todos) => i === 0 || distancia(p, todos[i - 1]!) > 1e-6);
    if (out.length < 2) out = [desde, hasta];
  }
  if (cache.size > 400) cache.clear();
  cache.set(clave, out);
  return out;
}

/** Longitud de un camino, en casillas. */
export function longitud(r: Pt[]): number {
  let total = 0;
  for (let i = 1; i < r.length; i++) total += distancia(r[i - 1]!, r[i]!);
  return total;
}

/** Punto del camino tras recorrer `d` casillas (se queda en los extremos si `d` se sale). */
export function puntoEn(r: Pt[], d: number): Pt {
  if (d <= 0) return r[0]!;
  let queda = d;
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1]!;
    const b = r[i]!;
    const tramo = distancia(a, b);
    if (queda <= tramo && tramo > 0) {
      const t = queda / tramo;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    queda -= tramo;
  }
  return r[r.length - 1]!;
}
