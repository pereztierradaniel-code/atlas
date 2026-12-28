// Embudo «Del plan a lo hecho» del Inicio (rediseño 2026-12, DISENO §1 y §4).
// Tareas con fecha de lunes a hoy: planeadas → empezadas → hechas → hechas a tiempo.

import { addDays } from '../time';

type FunnelTask = { dueDate: string | null; status: string; completedAt: string | null; projectId: string | null };
export type Funnel = { planeadas: number; empezadas: number; hechas: number; aTiempo: number };

/** Lunes de la semana de `date` (YYYY-MM-DD). */
export function weekStart(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // lunes = 0
  return addDays(date, -dow);
}

export function funnel(tasks: FunnelTask[], today: string, projectId?: string | null): Funnel {
  const from = weekStart(today);
  const out: Funnel = { planeadas: 0, empezadas: 0, hechas: 0, aTiempo: 0 };
  for (const t of tasks) {
    if (!t.dueDate || t.dueDate < from || t.dueDate > today || t.status === 'cancelada') continue;
    if (projectId !== undefined && t.projectId !== projectId) continue;
    out.planeadas++;
    if (t.status === 'en_progreso' || t.status === 'completada') out.empezadas++;
    if (t.status === 'completada') {
      out.hechas++;
      if (t.completedAt && t.completedAt.slice(0, 10) <= t.dueDate) out.aTiempo++;
    }
  }
  return out;
}
