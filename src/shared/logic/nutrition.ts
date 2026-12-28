import type { Food, Macros, MealEntry, MealUnit, NutritionGoal } from '../types';
import type { DateStr } from '../time';

export const ZERO_MACROS: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

/** Cantidad en la base del alimento (g o ml) para una cantidad y unidad dadas. */
export function toBaseAmount(food: Pick<Food, 'basis' | 'unitSize'>, quantity: number, unit: MealUnit): number {
  if (unit === 'unidad') {
    if (!food.unitSize) throw new Error('El alimento no tiene definido el tamano de una unidad');
    return quantity * food.unitSize;
  }
  if (unit !== food.basis) {
    throw new Error(`Unidad ${unit} incompatible con un alimento medido en ${food.basis}`);
  }
  return quantity;
}

export function macrosFor(food: Food, quantity: number, unit: MealUnit): Macros {
  const f = toBaseAmount(food, quantity, unit) / 100;
  return {
    kcal: food.kcalPer100 * f,
    protein: food.proteinPer100 * f,
    carbs: food.carbsPer100 * f,
    fat: food.fatPer100 * f,
  };
}

export function addMacros(a: Macros, b: Macros): Macros {
  return { kcal: a.kcal + b.kcal, protein: a.protein + b.protein, carbs: a.carbs + b.carbs, fat: a.fat + b.fat };
}

/** Totales del dia a partir de los registros. Los registros sin alimento conocido se ignoran y se informan. */
export function dailyTotals(
  entries: MealEntry[],
  foods: Map<string, Food>,
  date: DateStr,
): { totals: Macros; missingFoods: number; entries: number; includesDemo: boolean } {
  let totals = ZERO_MACROS;
  let missingFoods = 0;
  let count = 0;
  let includesDemo = false;
  for (const e of entries) {
    if (e.date !== date) continue;
    const food = foods.get(e.foodId);
    if (!food) {
      missingFoods++;
      continue;
    }
    totals = addMacros(totals, macrosFor(food, e.quantity, e.unit));
    count++;
    includesDemo ||= e.isDemo;
  }
  return { totals, missingFoods, entries: count, includesDemo };
}

/** Por debajo de estas calorias el dia esta a medio apuntar y no cuenta en graficas ni medias. */
export const MIN_KCAL_DIA = 1800;

/** Totales del dia solo si cuenta para graficas y medias; si no, null. */
export function totalesDiaCompleto(entries: MealEntry[], foods: Map<string, Food>, date: DateStr): Macros | null {
  const { totals } = dailyTotals(entries, foods, date);
  // Margen para que 1800 exactas no se pierdan por redondeo.
  return totals.kcal >= MIN_KCAL_DIA - 0.001 ? totals : null;
}

/** Objetivo vigente en una fecha: el de validFrom mas reciente que no sea posterior. */
export function goalFor(goals: NutritionGoal[], date: DateStr): NutritionGoal | null {
  let best: NutritionGoal | null = null;
  for (const g of goals) {
    if (g.validFrom <= date && (!best || g.validFrom > best.validFrom)) best = g;
  }
  return best;
}

export interface RingStats {
  consumed: number;
  goal: number | null;
  remaining: number | null;
  /** Porcentaje de cumplimiento; null si no hay objetivo. Puede superar 100. */
  pct: number | null;
}

export function ringStats(consumed: number, goal: number | null | undefined): RingStats {
  if (!goal || goal <= 0) return { consumed, goal: null, remaining: null, pct: null };
  return { consumed, goal, remaining: goal - consumed, pct: (consumed / goal) * 100 };
}

/** Alimentos usados con mas frecuencia en los ultimos registros, mas los marcados como favoritos. */
export function frequentFoods(entries: MealEntry[], foods: Food[], limit = 8): Food[] {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(e.foodId, (counts.get(e.foodId) ?? 0) + 1);
  return [...foods]
    .filter((f) => counts.has(f.id) || f.favorite)
    .sort((a, b) => (counts.get(b.id) ?? 0) + (b.favorite ? 0.5 : 0) - ((counts.get(a.id) ?? 0) + (a.favorite ? 0.5 : 0)))
    .slice(0, limit);
}

/** Unidad por defecto y cantidad tipica para anadir rapido un alimento. */
export function quickAddDefaults(food: Food): { quantity: number; unit: MealUnit } {
  if (food.unitSize) return { quantity: 1, unit: 'unidad' };
  return { quantity: 100, unit: food.basis };
}
