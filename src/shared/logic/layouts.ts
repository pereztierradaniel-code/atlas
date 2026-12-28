// Diseños del Inicio personalizable: cuadrícula de 12 columnas con ventanas.
// Especificación: docs/INICIO-PERSONALIZABLE.md. Las coordenadas van en columnas (x, w) y filas (y, h).

export const WIDGET_TYPES = [
  // Las 9 tarjetas del Inicio de siempre
  'news', 'gmail', 'calories', 'gym', 'sleep', 'tasks', 'balance', 'project', 'leisure',
  // Vistas de otros apartados
  'project-progress', 'godeye', 'brain', 'bank-chart',
] as const;

export type WidgetType = (typeof WIDGET_TYPES)[number];

export type LayoutItem = { id: string; type: WidgetType; x: number; y: number; w: number; h: number; config: Record<string, unknown> };
export type HomeLayout = { id: string; name: string; items: LayoutItem[] };

export const GRID_COLUMNS = 12;
export const MAX_ITEMS = 24;
export const MAX_LAYOUTS = 20;
export const CLASSIC_ID = 'clasico';
export const CLASSIC_NAME = 'Clásico';

const at = (id: string, type: WidgetType, x: number, y: number, w: number, h: number): LayoutItem => ({ id, type, x, y, w, h, config: {} });

/** El Inicio de siempre (src/client/components/widgets/homeCards.tsx), con los mismos anchos y en el mismo orden. */
export const CLASSIC_ITEMS: LayoutItem[] = [
  at('classic-news', 'news', 0, 0, 7, 6),
  at('classic-gmail', 'gmail', 7, 0, 5, 6),
  at('classic-calories', 'calories', 0, 6, 4, 5),
  at('classic-gym', 'gym', 4, 6, 4, 5),
  at('classic-sleep', 'sleep', 8, 6, 4, 5),
  at('classic-tasks', 'tasks', 0, 11, 6, 5),
  at('classic-balance', 'balance', 6, 11, 3, 5),
  at('classic-project', 'project', 9, 11, 3, 5),
  at('classic-leisure', 'leisure', 0, 16, 12, 5),
];

const TEMPLATES: Record<1 | 2 | 3 | 4, [number, number, number, number][]> = {
  1: [[0, 0, 12, 8]],
  2: [[0, 0, 6, 8], [6, 0, 6, 8]],
  3: [[0, 0, 8, 8], [8, 0, 4, 4], [8, 4, 4, 4]],
  4: [[0, 0, 6, 4], [6, 0, 6, 4], [0, 4, 6, 4], [6, 4, 6, 4]],
};

/** Ventanas de una plantilla de n ventanas; todas nacen con el mismo tipo de vista. */
export function templateItems(n: 1 | 2 | 3 | 4, type: WidgetType = 'project-progress'): LayoutItem[] {
  return TEMPLATES[n].map(([x, y, w, h], k) => at(`w${k + 1}`, type, x, y, w, h));
}

const overlaps = (a: LayoutItem, b: LayoutItem) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Devuelve los ids del primer par de ventanas que se pisan, o null. Tocarse por un borde no cuenta. */
export function findOverlap(items: LayoutItem[]): [string, string] | null {
  for (const [i, a] of items.entries()) {
    for (const b of items.slice(i + 1)) if (overlaps(a, b)) return [a.id, b.id];
  }
  return null;
}

/** Orden de lectura para el móvil: de arriba abajo y, en la misma fila, de izquierda a derecha. No modifica la entrada. */
export function stackForMobile(items: LayoutItem[]): LayoutItem[] {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Modo vista: comprime las filas a «bandas» para que el alto fijo de la rejilla no deje huecos.
 * Las bandas son los valores únicos ordenados de {y, y+h}; cada ventana va de la banda de su y a la
 * de su y+h (líneas de rejilla 1-based). Con grid-auto-rows: auto cada banda mide lo que su contenido.
 */
export function rowBands(items: LayoutItem[]): Record<string, { start: number; end: number }> {
  const edges = [...new Set(items.flatMap((it) => [it.y, it.y + it.h]))].sort((a, b) => a - b);
  const rank = new Map(edges.map((v, k) => [v, k + 1]));
  return Object.fromEntries(items.map((it) => [it.id, { start: rank.get(it.y)!, end: rank.get(it.y + it.h)! }]));
}

/** Ancho (en columnas de 12) de una ventana en pantallas medianas (900–1180 px), como las antiguas col-*. */
export const viewSpan = (w: number): 6 | 12 => (w <= 4 ? 6 : 12);

export const MAX_LAYOUT_NAME = 60;

/** Nombre de una copia: «Nombre (copia)», o «(copia 2)», «(copia 3)»… si ya existe (sin distinguir mayúsculas). El nombre base se recorta para caber en 60. */
export function copyName(base: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.toLocaleLowerCase()));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' (copia)' : ` (copia ${n})`;
    const name = `${base.slice(0, MAX_LAYOUT_NAME - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(name.toLocaleLowerCase())) return name;
  }
}
