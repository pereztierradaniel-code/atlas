// Calculos derivados compartidos por Inicio y las paginas de detalle.
// Toda la logica de negocio vive en @shared/logic; aqui solo se combinan consultas.

import { useMemo } from 'react';
import { addDays, dayRange, type DateStr } from '@shared/time';
import { dailyTotals, goalFor, ringStats } from '@shared/logic/nutrition';
import { classifyDay, minutesByKey } from '@shared/logic/intervals';
import { projectProgress } from '@shared/logic/projects';
import { balanceSummary } from '@shared/logic/finance';
import { routineForDate } from '@shared/logic/gym';
import { useGymCycle, useList } from './data';
import { usePrefs } from './prefs';

export function useDayNutrition(date: DateStr) {
  const foods = useList('foods');
  const meals = useList('meals', { from: date, to: date });
  const goals = useList('nutritionGoals');
  const data = useMemo(() => {
    if (!foods.data || !meals.data || !goals.data) return null;
    const map = new Map(foods.data.map((f) => [f.id, f]));
    const day = dailyTotals(meals.data, map, date);
    const goal = goalFor(goals.data, date);
    return {
      ...day,
      goal,
      kcal: ringStats(day.totals.kcal, goal?.kcal),
      protein: ringStats(day.totals.protein, goal?.protein),
      carbs: ringStats(day.totals.carbs, goal?.carbs),
      fat: ringStats(day.totals.fat, goal?.fat),
      foodMap: map,
      meals: meals.data,
    };
  }, [foods.data, meals.data, goals.data, date]);
  return { data, queries: [foods, meals, goals] };
}

export function useRoutineForDate(date: DateStr) {
  const routines = useList('routines');
  const cycle = useGymCycle();
  const sessions = useList('sessions', { from: date, to: date });
  const data = useMemo(() => {
    if (!routines.data || !sessions.data || cycle.data === undefined) return null;
    const routine = routineForDate(routines.data, date, cycle.data);
    const session = sessions.data.find((s) => (routine ? s.routineId === routine.id : true)) ?? sessions.data[0] ?? null;
    return { routine, session };
  }, [routines.data, sessions.data, cycle.data, date]);
  return { data, queries: [routines, sessions, cycle] };
}

export function useSleepFor(date: DateStr) {
  const sleep = useList('sleep', { from: date, to: date });
  return { data: sleep.data ? (sleep.data[0] ?? null) : undefined, queries: [sleep] };
}

export function useBalance() {
  const { settings } = usePrefs();
  const accounts = useList('accounts');
  const data = useMemo(() => (accounts.data ? balanceSummary(accounts.data, settings.currency) : null), [accounts.data, settings.currency]);
  return { data, accounts: accounts.data, queries: [accounts] };
}

export function useActiveProject() {
  return useProjectProgress(null);
}

/**
 * Progreso de un proyecto: el indicado por `projectId` o, si es null, el activo (o el primero sin archivar).
 * `missing` indica que se pidio un proyecto concreto que ya no existe.
 */
export function useProjectProgress(projectId: string | null) {
  const { settings } = usePrefs();
  const projects = useList('projects');
  // Con archivados: un widget fijado a un proyecto que luego se archiva sigue mostrando su progreso real.
  const tasks = useList('tasks', { archivados: true });
  const data = useMemo(() => {
    if (!projects.data || !tasks.data) return null;
    const chosen = projectId
      ? (projects.data.find((p) => p.id === projectId) ?? null)
      : (projects.data.find((p) => p.id === settings.activeProjectId && !p.archived) ?? projects.data.find((p) => !p.archived) ?? null);
    if (!chosen) return { project: null, progress: null, tasks: [], done: 0, total: 0, missing: projectId !== null };
    const own = tasks.data.filter((t) => t.projectId === chosen.id);
    const live = own.filter((t) => t.status !== 'cancelada');
    return {
      project: chosen,
      progress: projectProgress(own),
      tasks: own,
      done: live.filter((t) => t.status === 'completada').length,
      total: live.length,
      missing: false,
    };
  }, [projects.data, tasks.data, settings.activeProjectId, projectId]);
  return { data, queries: [projects, tasks] };
}

export function useDayTime(date: DateStr) {
  const { tz } = usePrefs();
  const range = dayRange(date, tz);
  const from = new Date(range[0]).toISOString();
  const to = new Date(range[1]).toISOString();
  const entries = useList('timeEntries', { from, to });
  const data = useMemo(() => (entries.data ? { ...classifyDay(entries.data, range), entries: entries.data } : null), [entries.data, range[0], range[1]]);
  return { data, queries: [entries] };
}

/** Rango [from, to] de N dias que termina en `end`. */
export function lastDays(end: DateStr, n: number): [DateStr, DateStr] {
  return [addDays(end, -(n - 1)), end];
}

export { minutesByKey };
