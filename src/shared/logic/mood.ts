// Ánimo y energía (rediseño 2026-12, DISENO §5.2): tres franjas al día, escala de 1 a 5.

import { addDays, toDateStr, toTimeStr } from '../time';

export const MOOD_SLOTS = ['10', '15', '21'] as const;
export type MoodSlot = (typeof MOOD_SLOTS)[number];

export const MOOD_SCALE = [
  { v: 1, t: 'Muy mal', cara: '😞' },
  { v: 2, t: 'Mal', cara: '🙁' },
  { v: 3, t: 'Normal', cara: '😐' },
  { v: 4, t: 'Bien', cara: '🙂' },
  { v: 5, t: 'Muy bien', cara: '😄' },
] as const;
export const ENERGY_SCALE = ['Agotado', 'Baja', 'Normal', 'Alta', 'A tope'] as const;

export interface MoodLog {
  id: string;
  date: string;
  slot: MoodSlot;
  mood: number;
  energy: number;
  origin: 'web' | 'telegram';
  createdAt: string;
  updatedAt: string;
}

/** Minutos que una franja sigue abierta para preguntar (y que duran los botones de Telegram). */
export const MOOD_VENTANA_MIN = 60;

/** Franja abierta ahora (su primera hora en la zona tz) o null. */
export function slotQueToca(now: Date, tz: string): { date: string; slot: MoodSlot } | null {
  const hora = toTimeStr(now, tz).slice(0, 2);
  const slot = MOOD_SLOTS.find((s) => s === hora);
  return slot ? { date: toDateStr(now, tz), slot } : null;
}

/** Franja que corresponde a una hora del día (la última que ya empezó; antes de las 10, la de las 10). */
export function slotDeHora(hhmm: string): MoodSlot {
  let s: MoodSlot = '10';
  for (const x of MOOD_SLOTS) if (hhmm >= `${x}:00`) s = x;
  return s;
}

export interface MoodDay {
  date: string;
  mood: number | null;
  energy: number | null;
  n: number;
}

/** Media diaria de los últimos `days` días hasta `today` (incluido). */
export function moodSummary(logs: Pick<MoodLog, 'date' | 'mood' | 'energy'>[], today: string, days: number): MoodDay[] {
  const out: MoodDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const del = logs.filter((l) => l.date === date);
    const avg = (k: 'mood' | 'energy') => (del.length ? Math.round((del.reduce((a, l) => a + l[k], 0) / del.length) * 10) / 10 : null);
    out.push({ date, mood: avg('mood'), energy: avg('energy'), n: del.length });
  }
  return out;
}
