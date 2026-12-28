// Lógica pura del modo edición del Inicio personalizable: encajar en la rejilla, mover, redimensionar
// y buscar hueco sin solapes. La usa src/client/pages/home/LayoutEditor.tsx (ratón y teclado).
// Política de solapes: un movimiento o redimensionado que pisaría otra ventana NO se acepta
// (la ventana se queda en su última posición válida). Con el teclado, al mover se salta al
// siguiente hueco libre en esa dirección para que una ventana vecina no bloquee el paso.

import { findOverlap, GRID_COLUMNS, MAX_ITEMS, type LayoutItem, type WidgetType } from './layouts';

export interface Size {
  w: number;
  h: number;
}

/** Alto máximo de una ventana en filas (igual que la validación del servidor). */
export const MAX_ROWS = 12;

const DEFAULT_MIN: Size = { w: 1, h: 1 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Ajusta tamaño y posición a la rejilla: enteros, mínimo respetado, dentro de las 12 columnas. */
export function snapItem(item: LayoutItem, min: Size = DEFAULT_MIN): LayoutItem {
  const w = clamp(Math.round(item.w), Math.min(min.w, GRID_COLUMNS), GRID_COLUMNS);
  const h = clamp(Math.round(item.h), Math.min(min.h, MAX_ROWS), MAX_ROWS);
  const x = clamp(Math.round(item.x), 0, GRID_COLUMNS - w);
  const y = Math.max(0, Math.round(item.y));
  return { ...item, x, y, w, h };
}

/** Sustituye la ventana `next` en la lista si no pisa a ninguna otra; si la pisa, devuelve null. */
export function tryPlace(items: LayoutItem[], next: LayoutItem): LayoutItem[] | null {
  const result = items.map((it) => (it.id === next.id ? next : it));
  return findOverlap(result) ? null : result;
}

/** Mueve una ventana a (x, y) encajando en la rejilla. null si solaparía o no existe. */
export function moveItem(items: LayoutItem[], id: string, x: number, y: number): LayoutItem[] | null {
  const item = items.find((it) => it.id === id);
  if (!item) return null;
  return tryPlace(items, snapItem({ ...item, x, y }, { w: item.w, h: item.h }));
}

/** Cambia el tamaño respetando el mínimo y el borde derecho. null si solaparía o no existe. */
export function resizeItem(items: LayoutItem[], id: string, w: number, h: number, min: Size = DEFAULT_MIN): LayoutItem[] | null {
  const item = items.find((it) => it.id === id);
  if (!item) return null;
  const nw = clamp(Math.round(w), Math.min(min.w, GRID_COLUMNS), GRID_COLUMNS - item.x);
  const nh = clamp(Math.round(h), Math.min(min.h, MAX_ROWS), MAX_ROWS);
  return tryPlace(items, { ...item, w: nw, h: nh });
}

/** Primer hueco libre (de arriba abajo y de izquierda a derecha) donde cabe una ventana w×h. */
export function firstFreeSpot(items: LayoutItem[], size: Size): { x: number; y: number } {
  const w = clamp(size.w, 1, GRID_COLUMNS);
  const bottom = items.reduce((m, it) => Math.max(m, it.y + it.h), 0);
  const probe = { id: '\u0000probe', type: 'news' as WidgetType, w, h: size.h, config: {} };
  for (let y = 0; y <= bottom; y++) {
    for (let x = 0; x + w <= GRID_COLUMNS; x++) {
      if (!findOverlap([...items, { ...probe, x, y }])) return { x, y };
    }
  }
  return { x: 0, y: bottom };
}

/** Añade una ventana de `type` en el primer hueco libre. null si ya hay MAX_ITEMS. */
export function addItem(items: LayoutItem[], type: WidgetType, size: Size, id: string, config: Record<string, unknown> = {}): LayoutItem[] | null {
  if (items.length >= MAX_ITEMS) return null;
  const w = clamp(size.w, 1, GRID_COLUMNS);
  const h = clamp(size.h, 1, MAX_ROWS);
  const { x, y } = firstFreeSpot(items, { w, h });
  return [...items, { id, type, x, y, w, h, config }];
}

/** Id nuevo que no choca con los existentes. */
export function newItemId(items: LayoutItem[], type: string): string {
  const ids = new Set(items.map((it) => it.id));
  for (let n = 1; ; n++) if (!ids.has(`${type}-${n}`)) return `${type}-${n}`;
}

export type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
const DELTA: Record<ArrowKey, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
export const isArrowKey = (k: string): k is ArrowKey => k in DELTA;

/**
 * Mueve con el teclado una casilla en la dirección de la flecha; si esa casilla está ocupada,
 * salta a la siguiente posición libre en la misma dirección. null si no hay ninguna (borde).
 */
export function moveByKey(items: LayoutItem[], id: string, key: ArrowKey): LayoutItem[] | null {
  const item = items.find((it) => it.id === id);
  if (!item) return null;
  const [dx, dy] = DELTA[key];
  const bottom = items.reduce((m, it) => Math.max(m, it.y + it.h), 0);
  for (let step = 1; ; step++) {
    const x = item.x + dx * step;
    const y = item.y + dy * step;
    if (x < 0 || x + item.w > GRID_COLUMNS || y < 0 || y > bottom) return null;
    const moved = tryPlace(items, { ...item, x, y });
    if (moved) return moved;
  }
}

/** Mayús + flecha: derecha/abajo agrandan, izquierda/arriba encogen una casilla. null si no se puede. */
export function resizeByKey(items: LayoutItem[], id: string, key: ArrowKey, min: Size = DEFAULT_MIN): LayoutItem[] | null {
  const item = items.find((it) => it.id === id);
  if (!item) return null;
  const [dx, dy] = DELTA[key];
  const w = item.w + dx;
  const h = item.h + dy;
  if (w < min.w || h < min.h || item.x + w > GRID_COLUMNS || h > MAX_ROWS || w < 1 || h < 1) return null;
  return tryPlace(items, { ...item, w, h });
}

/** Convierte un desplazamiento en píxeles en casillas, redondeando a la más cercana. */
export function pxToCells(px: number, cellPx: number, gapPx: number): number {
  return Math.round(px / (cellPx + gapPx));
}
