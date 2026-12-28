import { describe, expect, it } from 'vitest';
import { adjustedGoal, estimateMaintenance, KCAL_PER_KG, targetKcal, weeklyTrend } from '../src/shared/logic/weight';

const pts = (kgs: number[], start = '2026-11-01') =>
  kgs.map((kg, i) => {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), kg };
  });

describe('weeklyTrend', () => {
  it('devuelve null con pocos datos', () => {
    expect(weeklyTrend([])).toBeNull();
    expect(weeklyTrend(pts([80, 80.1]))).toBeNull();
  });
  it('calcula la pendiente semanal con regresión lineal', () => {
    // -0,1 kg al día = -0,7 kg/semana
    const t = weeklyTrend(pts([80, 79.9, 79.8, 79.7, 79.6, 79.5, 79.4, 79.3]))!;
    expect(t.kgPerWeek).toBeCloseTo(-0.7, 5);
    expect(t.days).toBe(7);
  });
  it('es robusta al ruido diario (usa todos los puntos)', () => {
    const t = weeklyTrend(pts([80, 80.4, 79.6, 80.2, 79.5, 80.0, 79.3, 79.8, 79.0, 79.5, 78.8, 79.2, 78.6, 78.9]))!;
    expect(t.kgPerWeek).toBeLessThan(-0.3);
    expect(t.kgPerWeek).toBeGreaterThan(-0.9);
  });
  it('ignora puntos fuera de la ventana', () => {
    const old = [{ date: '2026-01-01', kg: 100 }];
    const t = weeklyTrend([...old, ...pts([80, 80, 80, 80, 80, 80])], 14)!;
    expect(t.kgPerWeek).toBeCloseTo(0, 5);
  });
});

describe('calorías y peso', () => {
  it('estima el mantenimiento: ingesta media menos el balance por kg', () => {
    // comiendo 2000 y bajando 0,5 kg/semana → mantenimiento = 2000 + 0,5*7700/7
    expect(estimateMaintenance(2000, -0.5)).toBeCloseTo(2000 + (0.5 * KCAL_PER_KG) / 7, 5);
    expect(estimateMaintenance(2500, 0.25)).toBeCloseTo(2500 - (0.25 * KCAL_PER_KG) / 7, 5);
  });
  it('calcula las kcal objetivo para un ritmo semanal deseado', () => {
    expect(targetKcal(2600, 0)).toBe(2600);
    expect(targetKcal(2600, -0.5)).toBe(Math.round(2600 - (0.5 * KCAL_PER_KG) / 7));
    expect(targetKcal(2600, 0.25)).toBe(Math.round(2600 + (0.25 * KCAL_PER_KG) / 7));
  });
  it('reajusta macros: mantiene proteína y grasa y rellena con hidratos', () => {
    const g = adjustedGoal(2000, { protein: 150, fat: 60 });
    expect(g.kcal).toBe(2000);
    expect(g.protein).toBe(150);
    expect(g.fat).toBe(60);
    expect(g.carbs).toBe(Math.round((2000 - 150 * 4 - 60 * 9) / 4));
  });
  it('los hidratos nunca son negativos ni cero (el esquema exige > 0)', () => {
    expect(adjustedGoal(1000, { protein: 200, fat: 100 }).carbs).toBe(1);
  });
  it('sin proteína ni grasa previas usa reparto por defecto', () => {
    const g = adjustedGoal(2000, { protein: null, fat: null });
    expect(g.protein).toBeGreaterThan(0);
    expect(g.fat).toBeGreaterThan(0);
    expect(g.protein * 4 + g.fat * 9 + g.carbs * 4).toBeCloseTo(2000, -1);
  });
});
