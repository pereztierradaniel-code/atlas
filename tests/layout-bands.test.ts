import { describe, expect, it } from 'vitest';
import { CLASSIC_ITEMS, rowBands, viewSpan, type LayoutItem } from '../src/shared/logic/layouts';

// Modo vista del Inicio: filas comprimidas a bandas (sin huecos por alto fijo) y anchos intermedios.

const it2 = (id: string, x: number, y: number, w: number, h: number): LayoutItem => ({ id, type: 'news', x, y, w, h, config: {} });

describe('rowBands (filas comprimidas a bandas)', () => {
  it('«Clásico»: cada fila de tarjetas ocupa una sola banda', () => {
    const b = rowBands(CLASSIC_ITEMS);
    expect(b['classic-news']).toEqual({ start: 1, end: 2 });
    expect(b['classic-gmail']).toEqual({ start: 1, end: 2 });
    expect(b['classic-calories']).toEqual({ start: 2, end: 3 });
    expect(b['classic-tasks']).toEqual({ start: 3, end: 4 });
    expect(b['classic-leisure']).toEqual({ start: 4, end: 5 });
  });

  it('una ventana alta junto a dos bajas ocupa las dos bandas', () => {
    const b = rowBands([it2('alta', 0, 0, 8, 8), it2('arriba', 8, 0, 4, 4), it2('abajo', 8, 4, 4, 4)]);
    expect(b.alta).toEqual({ start: 1, end: 3 });
    expect(b.arriba).toEqual({ start: 1, end: 2 });
    expect(b.abajo).toEqual({ start: 2, end: 3 });
  });

  it('los huecos verticales vacíos no generan bandas', () => {
    const b = rowBands([it2('a', 0, 0, 6, 2), it2('b', 0, 10, 6, 2)]);
    expect(b.a).toEqual({ start: 1, end: 2 });
    // {0,2,10,12}: entre 2 y 10 queda una banda vacía (sin contenido, alto auto = 0).
    expect(b.b).toEqual({ start: 3, end: 4 });
  });

  it('lista vacía → objeto vacío', () => {
    expect(rowBands([])).toEqual({});
  });
});

describe('viewSpan (anchos entre 900 y 1180 px)', () => {
  it('las ventanas de 4 columnas o menos ocupan media fila; las demás, la fila entera', () => {
    expect(viewSpan(3)).toBe(6);
    expect(viewSpan(4)).toBe(6);
    expect(viewSpan(5)).toBe(12);
    expect(viewSpan(12)).toBe(12);
  });
});
