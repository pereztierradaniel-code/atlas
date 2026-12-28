// Red de terminales (fase 7 de Atlas, paso 6): nodos repartidos en capas y líneas dirigidas entre ellos.
// La capa 1 coordina y la última entrega el resultado; las líneas dicen quién puede escribir a quién
// (la comunicación real llega en el paso 8). Aquí solo hay tipos y lógica pura, que usan el servidor
// (para validar lo que manda el navegador) y la interfaz.

import { MAX_SESIONES } from './terminales';

export const MAX_NODOS_RED = MAX_SESIONES;
export const MAX_CAPAS = 6;
export const MAX_REDES = 12;
export const MAX_PLANTILLAS_RED = 24;
export const MAX_NOMBRE_RED = 40;

export interface NodoRed {
  id: string;
  /** Capa, empezando en 0. El orden dentro de la capa es el de la lista. */
  capa: number;
  /** Terminal que ocupa el nodo; null = hueco vacío. */
  sesionId: string | null;
  /** Centro del nodo en el lienzo (0..1) si Dani lo arrastró; null = se coloca solo. */
  x: number | null;
  y: number | null;
}

/** Línea dirigida de → a. Con `doble`, los dos pueden escribirse. */
export interface LineaRed {
  de: string;
  a: string;
  doble: boolean;
}

export interface RedTerminales {
  id: string;
  nombre: string;
  nodos: NodoRed[];
  lineas: LineaRed[];
  createdAt: string;
  updatedAt: string;
}

/** Línea de una plantilla: índices de los nodos contados capa a capa. */
export interface LineaPlantilla {
  de: number;
  a: number;
  doble: boolean;
}

export interface FormaRed {
  /** Terminales por capa, p. ej. [1, 2, 6, 3]. */
  capas: number[];
  /** null = cada nodo con todos los de la capa siguiente. */
  lineas: LineaPlantilla[] | null;
}

export interface PlantillaRed extends FormaRed {
  id: string;
  nombre: string;
  /** Las fijas vienen con la app y no se pueden borrar. */
  fija: boolean;
}

export const PLANTILLAS_RED_FIJAS: readonly PlantillaRed[] = [
  { id: 'fija-1-2-6-3', nombre: '1-2-6-3 · Red completa', capas: [1, 2, 6, 3], lineas: null, fija: true },
  { id: 'fija-1-3-1', nombre: '1-3-1 · Reparto y entrega', capas: [1, 3, 1], lineas: null, fija: true },
  { id: 'fija-1-2-1', nombre: '1-2-1 · Equipo pequeño', capas: [1, 2, 1], lineas: null, fija: true },
  { id: 'fija-1-1', nombre: '1-1 · Pareja', capas: [1, 1], lineas: null, fija: true },
];

const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/** «1-2-6-3» → [1, 2, 6, 3]. También admite flechas, comas y espacios. null si no vale. */
export function leerCapas(txt: string): number[] | null {
  const partes = txt.trim().split(/\s*(?:->|→|>|-|,|\s)\s*/).filter(Boolean);
  if (partes.length === 0 || partes.length > MAX_CAPAS) return null;
  const capas: number[] = [];
  for (const p of partes) {
    if (!/^\d{1,2}$/.test(p)) return null;
    const n = Number(p);
    if (n < 1) return null;
    capas.push(n);
  }
  return capas.reduce((a, b) => a + b, 0) <= MAX_NODOS_RED ? capas : null;
}

export function capasValidas(capas: unknown): capas is number[] {
  return Array.isArray(capas) && capas.every((n) => Number.isInteger(n)) && leerCapas(capas.join('-')) !== null;
}

/** Terminales por capa de una lista de nodos (las capas ya compactadas). */
export function capasDe(nodos: readonly NodoRed[]): number[] {
  const out: number[] = [];
  for (const n of nodos) out[n.capa] = (out[n.capa] ?? 0) + 1;
  return Array.from(out, (v) => v ?? 0);
}

export function nodosDeCapas(capas: readonly number[], nuevoId: () => string): NodoRed[] {
  const nodos: NodoRed[] = [];
  capas.forEach((cuantos, capa) => {
    for (let i = 0; i < cuantos; i++) nodos.push({ id: nuevoId(), capa, sesionId: null, x: null, y: null });
  });
  return nodos;
}

/** Cada nodo con todos los de la capa siguiente (como la imagen de referencia). */
export function lineasCompletas(nodos: readonly NodoRed[]): LineaRed[] {
  const lineas: LineaRed[] = [];
  for (const de of nodos) for (const a of nodos) if (a.capa === de.capa + 1) lineas.push({ de: de.id, a: a.id, doble: false });
  return lineas;
}

/** Nodos ordenados capa a capa (el orden que usan los índices de las plantillas). */
function porCapas(nodos: readonly NodoRed[]): NodoRed[] {
  return nodos.map((n, i) => ({ n, i })).sort((p, q) => p.n.capa - q.n.capa || p.i - q.i).map((p) => p.n);
}

export function redDePlantilla(forma: FormaRed, nuevoId: () => string): { nodos: NodoRed[]; lineas: LineaRed[] } {
  const nodos = nodosDeCapas(forma.capas, nuevoId);
  if (!forma.lineas) return { nodos, lineas: lineasCompletas(nodos) };
  let lineas: LineaRed[] = [];
  for (const l of forma.lineas) {
    const de = nodos[l.de];
    const a = nodos[l.a];
    if (!de || !a) continue;
    lineas = conectar(lineas, de.id, a.id);
    if (l.doble) lineas = lineas.map((x) => (mismaLinea(x, de.id, a.id) ? { ...x, doble: true } : x));
  }
  return { nodos, lineas };
}

/** La forma de una red (capas y líneas), sin terminales ni posiciones. */
export function plantillaDeRed(nodos: readonly NodoRed[], lineas: readonly LineaRed[]): FormaRed & { lineas: LineaPlantilla[] } {
  const orden = porCapas(compactarCapas(nodos));
  const indice = new Map(orden.map((n, i) => [n.id, i]));
  return {
    capas: capasDe(orden),
    lineas: lineas.flatMap((l) => {
      const de = indice.get(l.de);
      const a = indice.get(l.a);
      return de === undefined || a === undefined ? [] : [{ de, a, doble: l.doble }];
    }),
  };
}

const mismaLinea = (l: LineaRed, x: string, y: string) => (l.de === x && l.a === y) || (l.de === y && l.a === x);

/** Añade de → a. Si ya existe la contraria, pasa a doble sentido. Devuelve la misma lista si no cambia nada. */
export function conectar(lineas: readonly LineaRed[], de: string, a: string): LineaRed[] {
  const lista = lineas as LineaRed[];
  if (de === a) return lista;
  const i = lista.findIndex((l) => mismaLinea(l, de, a));
  if (i < 0) return [...lista, { de, a, doble: false }];
  const actual = lista[i]!;
  if (actual.doble || actual.de === de) return lista;
  return lista.map((l, j) => (j === i ? { ...l, doble: true } : l));
}

export function quitarLinea(lineas: readonly LineaRed[], x: string, y: string): LineaRed[] {
  return lineas.filter((l) => !mismaLinea(l, x, y));
}

export function invertirLinea(lineas: readonly LineaRed[], x: string, y: string): LineaRed[] {
  return lineas.map((l) => (mismaLinea(l, x, y) ? { de: l.a, a: l.de, doble: l.doble } : l));
}

export function alternarDoble(lineas: readonly LineaRed[], x: string, y: string): LineaRed[] {
  return lineas.map((l) => (mismaLinea(l, x, y) ? { ...l, doble: !l.doble } : l));
}

/** Renumera las capas para que no queden huecos (0, 1, 2…), sin cambiar el orden. */
export function compactarCapas(nodos: readonly NodoRed[]): NodoRed[] {
  const usadas = [...new Set(nodos.map((n) => n.capa))].sort((a, b) => a - b);
  const nueva = new Map(usadas.map((c, i) => [c, i]));
  return nodos.map((n) => (nueva.get(n.capa) === n.capa ? n : { ...n, capa: nueva.get(n.capa)! }));
}

export function quitarNodo(nodos: readonly NodoRed[], lineas: readonly LineaRed[], id: string): { nodos: NodoRed[]; lineas: LineaRed[] } {
  return {
    nodos: compactarCapas(nodos.filter((n) => n.id !== id)),
    lineas: lineas.filter((l) => l.de !== id && l.a !== id),
  };
}

export class RedNoValida extends Error {}

const coordenada = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

/**
 * Valida una red que llega del navegador. Lanza RedNoValida si la forma no es correcta; lo recuperable
 * se arregla (líneas repetidas o colgando, capas con huecos, terminales que ya no existen).
 */
export function normalizarRed(entrada: unknown, sesionesValidas?: ReadonlySet<string>): { nodos: NodoRed[]; lineas: LineaRed[] } {
  const e = entrada as { nodos?: unknown; lineas?: unknown } | null;
  if (!e || typeof e !== 'object' || !Array.isArray(e.nodos) || !Array.isArray(e.lineas)) throw new RedNoValida('Red no válida');
  if (e.nodos.length > MAX_NODOS_RED) throw new RedNoValida(`Una red tiene como mucho ${MAX_NODOS_RED} terminales`);
  if (e.lineas.length > MAX_NODOS_RED * MAX_NODOS_RED) throw new RedNoValida('Demasiadas líneas');

  const ids = new Set<string>();
  const sesiones = new Set<string>();
  const nodos: NodoRed[] = [];
  for (const crudo of e.nodos as Record<string, unknown>[]) {
    if (!crudo || typeof crudo !== 'object') throw new RedNoValida('Nodo no válido');
    const { id, capa, sesionId } = crudo;
    if (typeof id !== 'string' || !ID_RE.test(id) || ids.has(id)) throw new RedNoValida('Nodo no válido');
    if (typeof capa !== 'number' || !Number.isInteger(capa) || capa < 0 || capa > 99) throw new RedNoValida('Capa no válida');
    let sesion: string | null = null;
    if (sesionId !== null && sesionId !== undefined) {
      if (typeof sesionId !== 'string' || !ID_RE.test(sesionId)) throw new RedNoValida('Terminal no válida');
      if (sesiones.has(sesionId)) throw new RedNoValida('Una terminal solo puede estar en un nodo');
      sesiones.add(sesionId);
      sesion = !sesionesValidas || sesionesValidas.has(sesionId) ? sesionId : null;
    }
    const x = coordenada(crudo.x);
    const y = coordenada(crudo.y);
    ids.add(id);
    nodos.push({ id, capa, sesionId: sesion, x: x !== null && y !== null ? x : null, y: x !== null && y !== null ? y : null });
  }
  const compactos = compactarCapas(nodos);
  if (new Set(compactos.map((n) => n.capa)).size > MAX_CAPAS) throw new RedNoValida(`Una red tiene como mucho ${MAX_CAPAS} capas`);

  let lineas: LineaRed[] = [];
  for (const crudo of e.lineas as Record<string, unknown>[]) {
    if (!crudo || typeof crudo !== 'object') throw new RedNoValida('Línea no válida');
    const { de, a, doble } = crudo;
    if (typeof de !== 'string' || typeof a !== 'string') throw new RedNoValida('Línea no válida');
    if (!ids.has(de) || !ids.has(a) || de === a) continue;
    lineas = conectar(lineas, de, a);
    if (doble === true) lineas = lineas.map((l) => (mismaLinea(l, de, a) ? { ...l, doble: true } : l));
  }
  return { nodos: compactos, lineas };
}

/** Nombre limpio de una red o plantilla: sin caracteres de control y recortado. */
export function limpiarNombreRed(txt: unknown, porDefecto: string): string {
  const s = typeof txt === 'string' ? txt.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return (s || porDefecto).slice(0, MAX_NOMBRE_RED);
}
