// Daily tasks del rediseño 2026-12 (DISENO §5.3 y §5 bis).
// Reglas que marcan solas una tarea con datos que ya existen; lo marcado a mano siempre gana.

import { dayRange } from '../time';
import { clip, entryInterval, mergeIntervals, totalMs, type Interval } from './intervals';

export const AUTO_RULES = ['gimnasio', 'proyectos', 'proteina', 'sueno', 'plan'] as const;
export type AutoRule = (typeof AUTO_RULES)[number];

export const AUTO_RULE_LABEL: Record<AutoRule, string> = {
  gimnasio: 'Sesión de gimnasio terminada',
  proyectos: '1 h con tiempo registrado en proyectos',
  proteina: '150 g de proteína en Nutrición',
  sueno: 'Dormir entre 7 y 9 h (Sueño)',
  plan: 'Plan del día aceptado (Organizador)',
};

export interface DailyTask {
  id: string;
  title: string;
  autoRule: AutoRule | null;
  position: number;
  archived: boolean;
}
export type CheckOrigin = 'manual' | 'auto' | null;
export interface DailyCell {
  done: boolean;
  origin: CheckOrigin;
}
export interface DailyDay {
  date: string;
  checks: Record<string, DailyCell>;
  done: number;
}
export interface DailyResponse {
  tasks: DailyTask[];
  days: DailyDay[];
}

/** Las 10 de Dani (2026-12-09), con nombres cortos y en su orden. Se pueden editar en la web. */
export const DAILY_SEED: { title: string; autoRule: AutoRule | null }[] = [
  { title: 'Dormir 7-9 h', autoRule: 'sueno' },
  { title: '10 min movilidad', autoRule: null },
  { title: 'Estudiar IA', autoRule: null },
  { title: 'Aprender programación', autoRule: null },
  { title: 'Proyecto personal', autoRule: 'proyectos' },
  { title: 'Podcast educativo', autoRule: null },
  { title: 'Ordenar espacio', autoRule: null },
  { title: 'Gimnasio', autoRule: 'gimnasio' },
  { title: 'Creatina', autoRule: null },
  { title: 'Revisar progreso', autoRule: null },
];

export interface AutoData {
  tz: string;
  now: number;
  sessions: { date: string; status: string }[];
  timeEntries: { start: string; end: string | null; projectId: string | null }[];
  /** Gramos de proteína por fecha. */
  protein: Record<string, number>;
  /** Registros de sueño: `date` es la mañana en que termina. */
  sleep: { date: string; bedTime: string; wakeTime: string }[];
  /** Fechas con plan aceptado en el Organizador. */
  plans: string[];
}

export const PROYECTOS_MIN = 60;
export const PROTEINA_G = 150;
export const HORAS_SUENO_MIN = 7;
export const HORAS_SUENO_MAX = 9;

export function autoDone(rule: AutoRule, date: string, d: AutoData): boolean {
  switch (rule) {
    case 'gimnasio':
      return d.sessions.some((s) => s.date === date && s.status === 'completada');
    case 'proyectos': {
      const range = dayRange(date, d.tz);
      const ivs: Interval[] = d.timeEntries.filter((e) => e.projectId).map((e) => entryInterval(e, d.now));
      return totalMs(clip(mergeIntervals(ivs), range)) >= PROYECTOS_MIN * 60_000;
    }
    case 'proteina':
      return (d.protein[date] ?? 0) >= PROTEINA_G;
    case 'plan':
      return d.plans.includes(date);
    case 'sueno':
      // La noche que termina esa mañana: `date` del registro es el día en que te levantas.
      return d.sleep.some((s) => {
        const h = (Date.parse(s.wakeTime) - Date.parse(s.bedTime)) / 3_600_000;
        return s.date === date && h >= HORAS_SUENO_MIN && h <= HORAS_SUENO_MAX;
      });
  }
}

/** Lo manual gana solo si existe (Dani tocó la casilla); si no, manda la regla. */
export function resolveCheck(manual: { done: boolean } | undefined, auto: boolean | null): DailyCell {
  if (manual) return { done: manual.done, origin: 'manual' };
  if (auto) return { done: true, origin: 'auto' };
  return { done: false, origin: null };
}

/** Nivel del mapa de calor (`--n0` a `--n5`). */
export function dailyLevel(done: number, total: number): number {
  if (done <= 0 || total <= 0) return 0;
  return Math.min(5, Math.ceil((done / total) * 5));
}

/** Días seguidos con al menos la mitad hecha, contando hacia atrás desde el último día (hoy no rompe la racha si va a medias). */
export function streak(days: DailyDay[], total: number): number {
  if (!total) return 0;
  let n = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const ok = days[i]!.done * 2 >= total;
    if (ok) n++;
    else if (i !== days.length - 1) break;
  }
  return n;
}
