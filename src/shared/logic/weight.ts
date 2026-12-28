// Peso corporal: tendencia semanal y reajuste de calorías según lo que realmente ocurre.

import type { DateStr } from '../time';

/** Energía aproximada de un kg de peso corporal que se gana o se pierde. */
export const KCAL_PER_KG = 7700;

export interface WeightPoint {
  date: DateStr;
  kg: number;
}

export interface WeightTrend {
  /** Cambio estimado por semana (negativo = bajando). */
  kgPerWeek: number;
  /** Días entre la primera y la última medición usadas. */
  days: number;
  /** Número de mediciones usadas. */
  points: number;
}

const dayNumber = (d: DateStr) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

/**
 * Pendiente semanal por regresión lineal de las mediciones de los últimos `windowDays`
 * (contados hasta la medición más reciente). Devuelve null si hay muy pocos datos.
 */
export function weeklyTrend(points: WeightPoint[], windowDays = 28): WeightTrend | null {
  if (points.length === 0) return null;
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const end = dayNumber(sorted[sorted.length - 1]!.date);
  const used = sorted.filter((p) => dayNumber(p.date) > end - windowDays);
  if (used.length < 3) return null;
  const xs = used.map((p) => dayNumber(p.date));
  const span = xs[xs.length - 1]! - xs[0]!;
  if (span < 5) return null;
  const n = used.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = used.reduce((a, p) => a + p.kg, 0) / n;
  let num = 0;
  let den = 0;
  used.forEach((p, i) => {
    num += (xs[i]! - mx) * (p.kg - my);
    den += (xs[i]! - mx) ** 2;
  });
  if (den === 0) return null;
  return { kgPerWeek: (num / den) * 7, days: span, points: n };
}

/** Mantenimiento estimado (kcal/día): lo que comes más lo que tu cuerpo ha puesto o aportado de sus reservas. */
export function estimateMaintenance(avgIntakeKcal: number, kgPerWeek: number): number {
  return avgIntakeKcal - (kgPerWeek * KCAL_PER_KG) / 7;
}

/** Calorías diarias para conseguir un ritmo semanal (kg/semana, negativo = bajar) partiendo del mantenimiento. */
export function targetKcal(maintenance: number, desiredKgPerWeek: number): number {
  return Math.round(maintenance + (desiredKgPerWeek * KCAL_PER_KG) / 7);
}

/** Objetivo completo para unas kcal: conserva proteína y grasa y rellena el resto con hidratos. */
export function adjustedGoal(
  kcal: number,
  prev: { protein: number | null; fat: number | null },
): { kcal: number; protein: number; carbs: number; fat: number } {
  const protein = prev.protein ?? Math.round((kcal * 0.25) / 4);
  const fat = prev.fat ?? Math.round((kcal * 0.3) / 9);
  const carbs = Math.max(1, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { kcal, protein, carbs, fat };
}
