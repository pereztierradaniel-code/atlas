// GET /ios/resumen: lo que el iPhone guarda como «copia de lo último» para los widgets y las
// ventanas. Nunca lleva saldos (el saldo va aparte, en /ios/saldo, tras el PIN).
// Cada bloque solo aparece si el código tiene su permiso.

import { addDays, todayIn } from '@shared/time';
import { dailyTotals, frequentFoods, goalFor, quickAddDefaults } from '@shared/logic/nutrition';
import { plannedSets, routineForDate } from '@shared/logic/gym';
import { balanceSummary } from '@shared/logic/finance';
import type { GymCycle } from '@shared/types';
import type { AppContext } from '../context';
import { computeDaily } from '../routes/daily';
import type { Permisos } from './permisos';

export function resumenIos(ctx: AppContext, permisos: Permisos, version: string) {
  const fecha = todayIn(ctx.timeZone());
  const out: Record<string, unknown> = { version, fecha, generado: new Date().toISOString(), permisos };

  if (permisos.movimientos) {
    out.cuentas = ctx.repos.accounts
      .list()
      .filter((a) => !a.isDemo)
      .map((a) => ({ id: a.id, nombre: a.name, tipo: a.type }));
  }

  if (permisos.daily) {
    const d = computeDaily(ctx, fecha, fecha);
    const checks = d.days[0]?.checks ?? {};
    out.daily = d.tasks.map((t) => ({ id: t.id, titulo: t.title, hecho: !!checks[t.id]?.done, auto: checks[t.id]?.origin === 'auto' }));
  }

  if (permisos.sueno) {
    const s = ctx.repos.sleep.list({ where: ['date >= ?'], params: [addDays(fecha, -1)] }).sort((a, b) => b.date.localeCompare(a.date))[0];
    out.sueno = s
      ? { fecha: s.date, minutos: Math.round((Date.parse(s.wakeTime) - Date.parse(s.bedTime)) / 60_000), acostarse: s.bedTime, levantarse: s.wakeTime, origen: s.origin, calidad: s.quality }
      : null;
  }

  if (permisos.comida) {
    const foods = new Map(ctx.repos.foods.list().map((f) => [f.id, f]));
    const meals = ctx.repos.meals.list({ where: ['date = ?'], params: [fecha] });
    const { totals } = dailyTotals(meals, foods, fecha);
    const goal = goalFor(ctx.repos.nutritionGoals.list(), fecha);
    out.calorias = { kcal: Math.round(totals.kcal), objetivo: goal?.kcal ?? null, proteina: Math.round(totals.protein), objetivoProteina: goal?.protein ?? null };
    // Los mismos «Alimentos frecuentes» que el dashboard (8, con su cantidad típica).
    const recientes = ctx.repos.meals.list({ limit: 300 }).filter((m) => !m.isDemo);
    out.frecuentes = frequentFoods(recientes, [...foods.values()].filter((f) => !f.isDemo), 8).map((f) => {
      const d = quickAddDefaults(f);
      return { id: f.id, nombre: f.name, cantidad: d.quantity, unidad: d.unit, unidadNombre: f.unitName, unidadGramos: f.unitSize, base: f.basis, kcalPer100: f.kcalPer100, proteinPer100: f.proteinPer100 };
    });
  }

  if (permisos.gimnasio) out.gimnasio = gimnasioHoy(ctx, fecha);

  if (permisos.saldo) out.saldoTendencia = tendenciaSaldo(ctx, fecha);

  return out;
}

/**
 * Forma de la línea del saldo de los últimos 30 días para el fondo del widget: valores de 0 a 1
 * (sin escala ni cifras, así que no revela el dinero). Se reconstruye hacia atrás desde el total
 * actual restando los movimientos de cada día.
 */
export function tendenciaSaldo(ctx: AppContext, fecha: string): { puntos: number[]; sube: boolean } | null {
  const cuentas = ctx.repos.accounts.list().filter((a) => !a.isDemo);
  const { counted, total } = balanceSummary(cuentas, ctx.settings().currency);
  if (!counted.length) return null;
  const ids = counted.map((a) => a.id);
  const desde = addDays(fecha, -29);
  const filas = ctx.db
    .prepare(`SELECT date, sum(amount) s FROM transactions WHERE is_demo = 0 AND status = 'confirmada' AND date > ? AND account_id IN (${ids.map(() => '?').join(',')}) GROUP BY date`)
    .all(desde, ...ids) as { date: string; s: number }[];
  const porDia = new Map(filas.map((f) => [f.date, f.s]));
  let posterior = filas.filter((f) => f.date > fecha).reduce((n, f) => n + f.s, 0);
  const serie: number[] = [];
  for (let d = fecha; d >= desde; d = addDays(d, -1)) {
    serie.unshift(total - posterior);
    posterior += porDia.get(d) ?? 0;
  }
  const min = Math.min(...serie);
  const max = Math.max(...serie);
  const puntos = serie.map((v) => (max - min < 0.01 ? 0.5 : Math.round(((v - min) / (max - min)) * 100) / 100));
  return { puntos, sube: serie[serie.length - 1]! >= serie[0]! };
}

function gimnasioHoy(ctx: AppContext, fecha: string) {
  const rutina = routineForDate(ctx.repos.routines.list(), fecha, ctx.kv.get<GymCycle>('gymCycle'));
  if (!rutina) return null;
  const sesion = ctx.repos.sessions.list({ where: ['routine_id = ?', 'date = ?'], params: [rutina.id, fecha] })[0] ?? null;
  const sets = sesion ? ctx.repos.sets.list({ where: ['session_id = ?'], params: [sesion.id] }).filter((s) => s.completed) : [];
  return {
    rutinaId: rutina.id,
    nombre: rutina.name,
    sesionId: sesion?.id ?? null,
    terminado: sesion?.status === 'completada',
    ejercicios: rutina.exercises.map((re) => ({
      exerciseId: re.exerciseId,
      nombre: ctx.repos.exercises.get(re.exerciseId)?.name ?? 'Ejercicio',
      plan: plannedSets(re).map((p) => ({ n: p.setNumber, reps: p.reps, peso: p.weight, calentamiento: p.warmup })),
      hechas: sets
        .filter((s) => s.exerciseId === re.exerciseId)
        .sort((a, b) => a.setNumber - b.setNumber)
        .map((s) => ({ n: s.setNumber, reps: s.reps, peso: s.weight })),
    })),
  };
}

/** GET /ios/saldo (tras el PIN en el móvil): el mismo total que la web, sin duplicados. */
export function saldoIos(ctx: AppContext) {
  const s = ctx.settings();
  const cuentas = ctx.repos.accounts.list().filter((a) => !a.isDemo);
  const r = balanceSummary(cuentas, s.currency);
  return {
    total: Math.round(r.total * 100) / 100,
    moneda: s.currency,
    cuentas: r.counted.map((a) => ({ nombre: a.name, saldo: a.balance, fecha: a.balanceDate })),
  };
}
