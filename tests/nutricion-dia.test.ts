import { describe, expect, it } from 'vitest';
import { totalesDiaCompleto } from '../src/shared/logic/nutrition';
import type { Food, MealEntry } from '../src/shared/types';

const food = { id: 'f', basis: 'g', unitSize: null, kcalPer100: 100, proteinPer100: 10, carbsPer100: 0, fatPer100: 0 } as unknown as Food;
const foods = new Map([['f', food]]);
const comida = (quantity: number) => ({ date: '2026-12-20', foodId: 'f', quantity, unit: 'g', isDemo: false }) as MealEntry;

describe('días que cuentan para gráficas y medias', () => {
  it('un día con menos de 1800 kcal no cuenta', () => {
    expect(totalesDiaCompleto([comida(1799)], foods, '2026-12-20')).toBeNull();
  });
  it('un día sin nada apuntado no cuenta', () => {
    expect(totalesDiaCompleto([], foods, '2026-12-20')).toBeNull();
  });
  it('con 1800 kcal o más cuenta entero', () => {
    expect(totalesDiaCompleto([comida(1800)], foods, '2026-12-20')).toMatchObject({ kcal: 1800, protein: 180 });
  });
});
