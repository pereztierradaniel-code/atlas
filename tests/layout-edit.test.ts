import { describe, expect, it } from 'vitest';
import { CLASSIC_ITEMS, findOverlap, MAX_ITEMS, templateItems, type LayoutItem } from '../src/shared/logic/layouts';
import { addItem, firstFreeSpot, moveByKey, moveItem, newItemId, pxToCells, resizeByKey, resizeItem, snapItem } from '../src/shared/logic/layoutEdit';

// Modo edición del Inicio personalizable: encaje en la rejilla, colisiones, hueco libre y teclado.

const it2 = (id: string, x: number, y: number, w: number, h: number): LayoutItem => ({ id, type: 'news', x, y, w, h, config: {} });
const find = (items: LayoutItem[] | null, id: string) => items?.find((i) => i.id === id);

describe('snapItem (encaje en la rejilla)', () => {
  it('redondea a enteros y mete la ventana dentro de las 12 columnas', () => {
    expect(snapItem(it2('a', 10.6, -2.2, 4.4, 3.5))).toMatchObject({ x: 8, y: 0, w: 4, h: 4 });
  });
  it('respeta el tamaño mínimo y el máximo', () => {
    expect(snapItem(it2('a', 0, 0, 1, 1), { w: 3, h: 4 })).toMatchObject({ w: 3, h: 4 });
    expect(snapItem(it2('a', 0, 0, 20, 30))).toMatchObject({ w: 12, h: 12 });
  });
});

describe('moveItem / resizeItem (sin solapes)', () => {
  const items = [it2('a', 0, 0, 6, 4), it2('b', 6, 0, 6, 4)];
  it('acepta un movimiento a un hueco libre', () => {
    expect(find(moveItem(items, 'a', 0, 4), 'a')).toMatchObject({ x: 0, y: 4 });
  });
  it('rechaza un movimiento que pisaría otra ventana', () => {
    expect(moveItem(items, 'a', 3, 0)).toBeNull();
  });
  it('encaja al borde derecho si se suelta fuera', () => {
    expect(find(moveItem(items, 'a', 9, 5), 'a')).toMatchObject({ x: 6, y: 5 });
  });
  it('no modifica la lista original', () => {
    moveItem(items, 'a', 0, 4);
    expect(items[0]).toMatchObject({ x: 0, y: 0 });
  });
  it('redimensiona respetando mínimo y borde derecho', () => {
    const single = [it2('a', 4, 0, 4, 4)];
    expect(find(resizeItem(single, 'a', 2, 2, { w: 3, h: 3 }), 'a')).toMatchObject({ w: 3, h: 3 });
    expect(find(resizeItem(single, 'a', 20, 5), 'a')).toMatchObject({ w: 8, h: 5 });
  });
  it('rechaza un redimensionado que solaparía', () => {
    expect(resizeItem(items, 'a', 7, 4)).toBeNull();
  });
  it('devuelve null si la ventana no existe', () => {
    expect(moveItem(items, 'zz', 0, 0)).toBeNull();
    expect(resizeItem(items, 'zz', 2, 2)).toBeNull();
  });
});

describe('firstFreeSpot / addItem', () => {
  it('en un diseño vacío va arriba a la izquierda', () => {
    expect(firstFreeSpot([], { w: 4, h: 4 })).toEqual({ x: 0, y: 0 });
  });
  it('aprovecha el primer hueco de la primera fila donde cabe', () => {
    expect(firstFreeSpot([it2('a', 0, 0, 8, 4)], { w: 4, h: 4 })).toEqual({ x: 8, y: 0 });
  });
  it('si no cabe en ningún hueco, va debajo de todo', () => {
    expect(firstFreeSpot(templateItems(4), { w: 6, h: 6 })).toEqual({ x: 0, y: 8 });
  });
  it('encuentra huecos intermedios', () => {
    const items = [it2('a', 0, 0, 12, 2), it2('b', 0, 2, 4, 3), it2('c', 8, 2, 4, 3), it2('d', 0, 5, 12, 2)];
    expect(firstFreeSpot(items, { w: 4, h: 3 })).toEqual({ x: 4, y: 2 });
  });
  it('addItem añade sin solapes al Clásico y con el tamaño pedido', () => {
    const out = addItem(CLASSIC_ITEMS, 'godeye', { w: 6, h: 6 }, 'godeye-1');
    expect(out).toHaveLength(CLASSIC_ITEMS.length + 1);
    expect(findOverlap(out!)).toBeNull();
    expect(find(out, 'godeye-1')).toMatchObject({ x: 0, y: 21, w: 6, h: 6, type: 'godeye' });
  });
  it('addItem respeta MAX_ITEMS', () => {
    const full = Array.from({ length: MAX_ITEMS }, (_, k) => it2(`i${k}`, 0, k, 1, 1));
    expect(addItem(full, 'news', { w: 2, h: 2 }, 'x')).toBeNull();
  });
  it('newItemId no repite ids', () => {
    expect(newItemId([it2('news-1', 0, 0, 1, 1), it2('news-2', 1, 0, 1, 1)], 'news')).toBe('news-3');
  });
});

describe('teclado', () => {
  it('las flechas mueven una casilla', () => {
    const items = [it2('a', 2, 2, 2, 2)];
    expect(find(moveByKey(items, 'a', 'ArrowLeft'), 'a')).toMatchObject({ x: 1, y: 2 });
    expect(find(moveByKey(items, 'a', 'ArrowUp'), 'a')).toMatchObject({ x: 2, y: 1 });
    expect(find(moveByKey(items, 'a', 'ArrowDown'), 'a')).toMatchObject({ x: 2, y: 3 });
  });
  it('en el borde no se mueve', () => {
    expect(moveByKey([it2('a', 0, 0, 2, 2)], 'a', 'ArrowLeft')).toBeNull();
    expect(moveByKey([it2('a', 10, 0, 2, 2)], 'a', 'ArrowRight')).toBeNull();
    expect(moveByKey([it2('a', 0, 0, 2, 2)], 'a', 'ArrowUp')).toBeNull();
  });
  it('salta por encima de una ventana vecina al siguiente hueco libre', () => {
    const items = [it2('a', 0, 0, 4, 2), it2('b', 4, 0, 4, 2)];
    expect(find(moveByKey(items, 'a', 'ArrowRight'), 'a')).toMatchObject({ x: 8, y: 0 });
    const col = [it2('a', 0, 0, 4, 2), it2('b', 0, 2, 4, 2)];
    expect(find(moveByKey(col, 'a', 'ArrowDown'), 'a')).toMatchObject({ x: 0, y: 4 });
  });
  it('sin hueco en esa dirección devuelve null', () => {
    expect(moveByKey([it2('a', 0, 0, 6, 2), it2('b', 6, 0, 6, 2)], 'a', 'ArrowRight')).toBeNull();
  });
  it('Mayús+flechas redimensionan respetando mínimo, borde y vecinos', () => {
    const items = [it2('a', 0, 0, 4, 4), it2('b', 5, 0, 4, 4)];
    expect(find(resizeByKey(items, 'a', 'ArrowRight'), 'a')).toMatchObject({ w: 5, h: 4 });
    expect(find(resizeByKey(items, 'a', 'ArrowDown'), 'a')).toMatchObject({ w: 4, h: 5 });
    expect(find(resizeByKey(items, 'a', 'ArrowLeft', { w: 3, h: 3 }), 'a')).toMatchObject({ w: 3 });
    expect(resizeByKey([it2('a', 0, 0, 3, 3)], 'a', 'ArrowLeft', { w: 3, h: 3 })).toBeNull();
    const touching = [it2('a', 0, 0, 5, 4), it2('b', 5, 0, 4, 4)];
    expect(resizeByKey(touching, 'a', 'ArrowRight')).toBeNull();
    expect(resizeByKey([it2('a', 8, 0, 4, 4)], 'a', 'ArrowRight')).toBeNull();
  });
});

describe('pxToCells', () => {
  it('redondea a la casilla más cercana teniendo en cuenta el hueco', () => {
    expect(pxToCells(0, 60, 20)).toBe(0);
    expect(pxToCells(39, 60, 20)).toBe(0);
    expect(pxToCells(41, 60, 20)).toBe(1);
    expect(pxToCells(-170, 60, 20)).toBe(-2);
  });
});
