import type { GymCycle, Id, PlannedSet, Routine, RoutineExercise, SetLog, WorkoutSession } from '../types';
import { addDays, diffDays, isoWeekday, type DateStr } from '../time';

/** Dias de entreno del ciclo en [from, to). */
function trainingDaysBetween(trainingWeekdays: number[], from: DateStr, to: DateStr): number {
  const days = diffDays(to, from);
  const weeks = Math.floor(days / 7);
  let count = weeks * trainingWeekdays.length;
  for (let i = weeks * 7; i < days; i++) if (trainingWeekdays.includes(isoWeekday(addDays(from, i)))) count++;
  return count;
}

/** Rutina del ciclo rotativo para una fecha; null en dias de descanso. */
export function cycleRoutineId(cycle: GymCycle, date: DateStr): Id | null {
  const n = cycle.routineIds.length;
  if (!n || !cycle.trainingWeekdays.includes(isoWeekday(date))) return null;
  const k = date >= cycle.anchorDate
    ? trainingDaysBetween(cycle.trainingWeekdays, cycle.anchorDate, date)
    : -trainingDaysBetween(cycle.trainingWeekdays, date, cycle.anchorDate);
  return cycle.routineIds[((k % n) + n) % n]!;
}

/** Reinicia el ciclo para que routineId toque en date; el orden de las rutinas se conserva. */
export function restartCycleOn(cycle: GymCycle, date: DateStr, routineId: Id): GymCycle {
  const i = cycle.routineIds.indexOf(routineId);
  if (i < 0) return cycle;
  return { ...cycle, anchorDate: date, routineIds: [...cycle.routineIds.slice(i), ...cycle.routineIds.slice(0, i)] };
}

/** Las rutinas con dia fijo mandan; si ninguna tiene ese dia, se usa el ciclo rotativo. */
export function routineForDate(routines: Routine[], date: DateStr, cycle?: GymCycle | null): Routine | null {
  const wd = isoWeekday(date);
  const fixed = routines.find((r) => r.weekdays.includes(wd));
  if (fixed || !cycle) return fixed ?? null;
  const id = cycleRoutineId(cycle, date);
  return routines.find((r) => r.id === id) ?? null;
}

export interface PlannedSetRow extends PlannedSet {
  setNumber: number;
}

/** Series que tocan en un ejercicio: el detalle por serie si existe; si no, sets x reps x peso. */
export function plannedSets(re: RoutineExercise): PlannedSetRow[] {
  if (re.plan?.length) return re.plan.map((p, i) => ({ setNumber: i + 1, reps: p.reps, weight: p.weight, warmup: p.warmup, label: p.label }));
  return Array.from({ length: re.sets }, (_, i) => ({ setNumber: i + 1, reps: re.reps, weight: re.weight, warmup: false, label: null }));
}

export function sessionProgress(sets: Pick<SetLog, 'completed'>[]): { done: number; total: number; pct: number } {
  const total = sets.length;
  const done = sets.filter((s) => s.completed).length;
  return { done, total, pct: total ? (done / total) * 100 : 0 };
}

export interface ExercisePoint {
  sessionId: string;
  date: DateStr;
  /** Peso maximo levantado en una serie completada. */
  topWeight: number;
  /** Repeticiones de la mejor serie con ese peso. */
  repsAtTop: number;
  /** Repeticiones maximas en cualquier serie completada. */
  maxReps: number;
  /** Fuerza estimada (Epley) de la mejor serie: combina peso y repeticiones. Null si todo fueron dropsets. */
  strength: number | null;
  volume: number;
  isDemo: boolean;
}

/** A partir de aqui mas repeticiones no suben la estimacion (decidido por Dani): una serie muy ligera y larga no mide fuerza. */
const MAX_REPS_FUERZA = 20;

/** Historial de un ejercicio construido solo con series completadas y registradas. */
export function exerciseHistory(sessions: WorkoutSession[], sets: SetLog[], exerciseId: string): ExercisePoint[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const grouped = new Map<string, SetLog[]>();
  for (const s of sets) {
    if (s.exerciseId !== exerciseId || !s.completed || !byId.has(s.sessionId)) continue;
    const list = grouped.get(s.sessionId) ?? [];
    list.push(s);
    grouped.set(s.sessionId, list);
  }
  const points: ExercisePoint[] = [];
  for (const [sessionId, list] of grouped) {
    const session = byId.get(sessionId)!;
    const topWeight = Math.max(...list.map((s) => s.weight));
    // Una serie con 0 repeticiones es un dropset: solo se apuntan los kilos.
    const conReps = list.filter((s) => s.reps > 0);
    points.push({
      sessionId,
      date: session.date,
      topWeight,
      repsAtTop: Math.max(...list.filter((s) => s.weight === topWeight).map((s) => s.reps)),
      maxReps: Math.max(...list.map((s) => s.reps)),
      strength: conReps.length ? Math.max(...conReps.map((s) => s.weight * (1 + Math.min(s.reps, MAX_REPS_FUERZA) / 30))) : null,
      volume: list.reduce((acc, s) => acc + s.reps * s.weight, 0),
      isDemo: session.isDemo,
    });
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

export interface Improvement {
  kind: 'peso' | 'repeticiones' | 'volumen';
  previous: number;
  current: number;
  delta: number;
}

/** Mejoras de la ultima sesion frente a la anterior. Sin dos registros, no hay comparacion. */
export function compareLastTwo(points: ExercisePoint[]): Improvement[] | null {
  if (points.length < 2) return null;
  const prev = points[points.length - 2]!;
  const cur = points[points.length - 1]!;
  const out: Improvement[] = [];
  const push = (kind: Improvement['kind'], p: number, c: number) => out.push({ kind, previous: p, current: c, delta: c - p });
  push('peso', prev.topWeight, cur.topWeight);
  // Sin repeticiones apuntadas (dropset) solo se puede comparar el peso.
  if (prev.strength === null || cur.strength === null) return out;
  if (prev.topWeight === cur.topWeight) push('repeticiones', prev.repsAtTop, cur.repsAtTop);
  push('volumen', prev.volume, cur.volume);
  return out;
}
