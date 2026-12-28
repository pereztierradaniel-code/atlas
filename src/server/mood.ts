// Registros de ánimo y energía (tabla mood_logs, ver db/rediseno.ts). Uno por fecha y franja.

import { randomUUID } from 'node:crypto';
import type { MoodLog, MoodSlot } from '@shared/logic/mood';
import type { AppContext } from './context';

type Row = { id: string; date: string; slot: MoodSlot; mood: number; energy: number; origin: MoodLog['origin']; created_at: string; updated_at: string };
const toLog = (r: Row): MoodLog => ({
  id: r.id,
  date: r.date,
  slot: r.slot,
  mood: r.mood,
  energy: r.energy,
  origin: r.origin,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function listMood(ctx: AppContext, from: string, to: string): MoodLog[] {
  return (ctx.db.prepare('SELECT * FROM mood_logs WHERE date BETWEEN ? AND ? ORDER BY date, slot').all(from, to) as Row[]).map(toLog);
}

export function getMood(ctx: AppContext, date: string, slot: MoodSlot): MoodLog | undefined {
  const r = ctx.db.prepare('SELECT * FROM mood_logs WHERE date = ? AND slot = ?').get(date, slot) as Row | undefined;
  return r ? toLog(r) : undefined;
}

export function saveMood(ctx: AppContext, v: { date: string; slot: MoodSlot; mood: number; energy: number; origin: MoodLog['origin'] }): MoodLog {
  const now = new Date().toISOString();
  ctx.db
    .prepare(
      `INSERT INTO mood_logs (id, date, slot, mood, energy, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date, slot) DO UPDATE SET mood = excluded.mood, energy = excluded.energy, origin = excluded.origin, updated_at = excluded.updated_at`,
    )
    .run(randomUUID(), v.date, v.slot, v.mood, v.energy, v.origin, now, now);
  return getMood(ctx, v.date, v.slot)!;
}

export function deleteMood(ctx: AppContext, date: string, slot: MoodSlot): boolean {
  return ctx.db.prepare('DELETE FROM mood_logs WHERE date = ? AND slot = ?').run(date, slot).changes > 0;
}
