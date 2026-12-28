// Tratamiento de intervalos de tiempo sin doble conteo.
// Todos los tiempos en milisegundos UTC; los intervalos son semiabiertos [start, end).

import type { TimeCategory, TimeEntry } from '../types';

export type Interval = [number, number];

export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export function clip(intervals: Interval[], range: Interval): Interval[] {
  const out: Interval[] = [];
  for (const [s, e] of intervals) {
    const cs = Math.max(s, range[0]);
    const ce = Math.min(e, range[1]);
    if (ce > cs) out.push([cs, ce]);
  }
  return out;
}

/** Resta b de a (ambos ya fusionados). */
export function subtract(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const [s0, e0] of a) {
    let s = s0;
    for (const [bs, be] of b) {
      if (be <= s || bs >= e0) continue;
      if (bs > s) out.push([s, bs]);
      s = Math.max(s, be);
      if (s >= e0) break;
    }
    if (s < e0) out.push([s, e0]);
  }
  return out;
}

export const totalMs = (intervals: Interval[]) => intervals.reduce((acc, [s, e]) => acc + (e - s), 0);

/** Intervalo de una entrada; un cronometro en marcha termina en `now`. */
export function entryInterval(e: Pick<TimeEntry, 'start' | 'end'>, now: number): Interval {
  return [Date.parse(e.start), e.end ? Date.parse(e.end) : now];
}

/**
 * Orden de prioridad cuando dos categorias se solapan: un minuto registrado a
 * la vez como trabajo y ocio cuenta solo como trabajo; asi la suma de categorias
 * nunca supera la duracion del dia.
 */
export const CATEGORY_PRIORITY: TimeCategory[] = ['trabajo', 'ocio', 'otro'];

export interface DayBreakdown {
  dayMinutes: number;
  minutes: Record<TimeCategory, number>;
  unclassifiedMinutes: number;
  includesDemo: boolean;
}

export function classifyDay(entries: TimeEntry[], range: Interval, now: number = Date.now()): DayBreakdown {
  const dayMinutes = (range[1] - range[0]) / 60_000;
  const minutes: Record<TimeCategory, number> = { trabajo: 0, ocio: 0, otro: 0 };
  let claimed: Interval[] = [];
  let includesDemo = false;
  for (const cat of CATEGORY_PRIORITY) {
    const own = entries.filter((e) => e.category === cat);
    const ivs = mergeIntervals(clip(own.map((e) => entryInterval(e, now)), range));
    if (ivs.length) includesDemo ||= own.some((e) => e.isDemo);
    const free = subtract(ivs, claimed);
    minutes[cat] = totalMs(free) / 60_000;
    claimed = mergeIntervals([...claimed, ...ivs]);
  }
  const unclassifiedMinutes = Math.max(0, dayMinutes - totalMs(claimed) / 60_000);
  return { dayMinutes, minutes, unclassifiedMinutes, includesDemo };
}

/** Minutos sin solapes agrupados por una clave (proyecto, tarea, app...). */
export function minutesByKey(
  entries: TimeEntry[],
  key: (e: TimeEntry) => string | null,
  range: Interval | null,
  now: number = Date.now(),
): Map<string, number> {
  const groups = new Map<string, Interval[]>();
  for (const e of entries) {
    const k = key(e);
    if (k === null) continue;
    const list = groups.get(k) ?? [];
    list.push(entryInterval(e, now));
    groups.set(k, list);
  }
  const out = new Map<string, number>();
  for (const [k, ivs] of groups) {
    const merged = mergeIntervals(range ? clip(ivs, range) : ivs);
    const m = totalMs(merged) / 60_000;
    if (m > 0) out.set(k, m);
  }
  return out;
}

/** Minutos de una categoria en cada hora (0-23) para un conjunto de dias. */
export function minutesPerHour(
  entries: TimeEntry[],
  dayRanges: Interval[],
  hourOf: (ms: number) => number,
  now: number = Date.now(),
): number[] {
  const hours = new Array<number>(24).fill(0);
  const merged = mergeIntervals(entries.map((e) => entryInterval(e, now)));
  for (const range of dayRanges) {
    for (const [s, e] of clip(merged, range)) {
      // Se recorre en pasos de minuto alineados a la hora local.
      let t = s;
      while (t < e) {
        const h = hourOf(t);
        const next = Math.min(e, (Math.floor(t / 60_000) + 1) * 60_000);
        hours[h] = hours[h]! + (next - t) / 60_000;
        t = next;
      }
    }
  }
  return hours;
}
