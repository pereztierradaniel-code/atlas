import { describe, expect, it } from 'vitest';
import { CLASSIC_ITEMS, WIDGET_TYPES, findOverlap, stackForMobile, templateItems, type LayoutItem } from '../src/shared/logic/layouts';
import { layoutItemsSchema } from '../src/shared/schemas';

// Especificacion del Inicio personalizable: docs/INICIO-PERSONALIZABLE.md

const item = (id: string, x: number, y: number, w: number, h: number): LayoutItem => ({ id, type: 'project-progress', x, y, w, h, config: {} });

describe('catálogo de vistas', () => {
  it('incluye las 9 tarjetas actuales y las vistas nuevas de otros apartados', () => {
    for (const t of ['news', 'gmail', 'calories', 'gym', 'sleep', 'tasks', 'balance', 'project', 'leisure']) expect(WIDGET_TYPES).toContain(t);
    for (const t of ['project-progress', 'godeye', 'brain', 'bank-chart']) expect(WIDGET_TYPES).toContain(t);
  });
});

describe('diseño «Clásico»', () => {
  it('tiene las 9 tarjetas del Inicio actual, una de cada', () => {
    expect(CLASSIC_ITEMS.map((i) => i.type).sort()).toEqual(['balance', 'calories', 'gmail', 'gym', 'leisure', 'news', 'project', 'sleep', 'tasks']);
  });
  it('es válido y sin solapes', () => {
    expect(layoutItemsSchema.safeParse(CLASSIC_ITEMS).success).toBe(true);
    expect(findOverlap(CLASSIC_ITEMS)).toBeNull();
  });
});

describe('plantillas', () => {
  it.each([1, 2, 3, 4] as const)('la de %i ventanas tiene ese número de ventanas, sin solapes y dentro de 12 columnas', (n) => {
    const items = templateItems(n);
    expect(items).toHaveLength(n);
    expect(findOverlap(items)).toBeNull();
    for (const i of items) expect(i.x + i.w).toBeLessThanOrEqual(12);
  });
  it('la de 4 ventanas es una rejilla 2×2 de 6 columnas', () => {
    const items = templateItems(4);
    expect(items.map(({ x, y, w, h }) => [x, y, w, h])).toEqual([
      [0, 0, 6, 4],
      [6, 0, 6, 4],
      [0, 4, 6, 4],
      [6, 4, 6, 4],
    ]);
  });
  it('cada ventana tiene un id distinto', () => {
    const ids = templateItems(4).map((i) => i.id);
    expect(new Set(ids).size).toBe(4);
  });
});

describe('solapes', () => {
  it('detecta dos ventanas que se pisan y devuelve sus ids', () => {
    expect(findOverlap([item('a', 0, 0, 6, 4), item('b', 5, 3, 4, 4)])).toEqual(['a', 'b']);
  });
  it('ventanas que solo se tocan por un borde no se solapan', () => {
    expect(findOverlap([item('a', 0, 0, 6, 4), item('b', 6, 0, 6, 4), item('c', 0, 4, 12, 2)])).toBeNull();
  });
});

describe('validación de ventanas', () => {
  it('rechaza una ventana que se sale de las 12 columnas', () => {
    expect(layoutItemsSchema.safeParse([item('a', 8, 0, 6, 4)]).success).toBe(false);
  });
  it('rechaza tamaños no enteros o fuera de rango', () => {
    expect(layoutItemsSchema.safeParse([item('a', 0, 0, 2.5, 4)]).success).toBe(false);
    expect(layoutItemsSchema.safeParse([item('a', 0, 0, 0, 4)]).success).toBe(false);
    expect(layoutItemsSchema.safeParse([item('a', 0, 0, 6, 13)]).success).toBe(false);
  });
  it('rechaza un tipo de vista desconocido', () => {
    expect(layoutItemsSchema.safeParse([{ ...item('a', 0, 0, 6, 4), type: 'inventado' }]).success).toBe(false);
  });
  it('rechaza ventanas solapadas', () => {
    expect(layoutItemsSchema.safeParse([item('a', 0, 0, 6, 4), item('b', 3, 2, 6, 4)]).success).toBe(false);
  });
  it('rechaza ids repetidos', () => {
    expect(layoutItemsSchema.safeParse([item('a', 0, 0, 6, 4), item('a', 6, 0, 6, 4)]).success).toBe(false);
  });
  it('rechaza más de 24 ventanas', () => {
    const many = Array.from({ length: 25 }, (_, k) => item(`w${k}`, 0, k, 12, 1));
    expect(layoutItemsSchema.safeParse(many).success).toBe(false);
  });
});

describe('móvil: ventanas apiladas', () => {
  it('ordena de arriba abajo y, en la misma fila, de izquierda a derecha', () => {
    const items = [item('abajo', 0, 4, 12, 2), item('derecha', 6, 0, 6, 4), item('izquierda', 0, 0, 6, 4)];
    expect(stackForMobile(items).map((i) => i.id)).toEqual(['izquierda', 'derecha', 'abajo']);
  });
  it('no modifica el diseño original', () => {
    const items = [item('b', 6, 0, 6, 4), item('a', 0, 0, 6, 4)];
    stackForMobile(items);
    expect(items.map((i) => i.id)).toEqual(['b', 'a']);
  });
});
