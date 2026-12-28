import type { Priority, Task } from '../types';
import type { DateStr } from '../time';

const PRIORITY_ORDER: Record<Priority, number> = { alta: 0, media: 1, baja: 2 };

/** Collator con orden numérico: "1.10" va después de "1.9", no antes. */
const titleCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Progreso ponderado: suma de pesos de tareas completadas / suma de pesos de
 * las tareas vigentes (las canceladas no cuentan). null si no hay tareas.
 */
export function projectProgress(tasks: Pick<Task, 'status' | 'weight'>[]): number | null {
  let total = 0;
  let done = 0;
  for (const t of tasks) {
    if (t.status === 'cancelada') continue;
    total += t.weight;
    if (t.status === 'completada') done += t.weight;
  }
  return total > 0 ? (done / total) * 100 : null;
}

/**
 * Progreso que tenia el proyecto al final de cada fecha, reconstruido a partir
 * de la fecha de creacion y de la fecha de finalizacion de cada tarea.
 * `dateOf` convierte un instante ISO en fecha local del usuario.
 */
export function progressHistory(
  tasks: Task[],
  dates: DateStr[],
  dateOf: (iso: string) => DateStr,
): (number | null)[] {
  return dates.map((d) => {
    const existing = tasks.filter((t) => dateOf(t.createdAt) <= d);
    return projectProgress(
      existing.map((t) => ({
        weight: t.weight,
        status:
          t.status === 'completada' && t.completedAt && dateOf(t.completedAt) <= d
            ? 'completada'
            : t.status === 'cancelada'
              ? 'cancelada'
              : 'pendiente',
      })),
    );
  });
}

export function sortTasks<T extends Pick<Task, 'priority' | 'status' | 'dueDate' | 'dueTime' | 'title'>>(tasks: T[]): T[] {
  const done = (t: T) => (t.status === 'completada' || t.status === 'cancelada' ? 1 : 0);
  // Entre las vivas, primero las que están en progreso; dentro de cada grupo manda la prioridad.
  const parada = (t: T) => (t.status === 'en_progreso' ? 0 : 1);
  return [...tasks].sort(
    (a, b) =>
      done(a) - done(b) ||
      parada(a) - parada(b) ||
      PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
      (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
      (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') ||
      titleCollator.compare(a.title, b.title),
  );
}

export function isTaskDone(t: Pick<Task, 'status'>): boolean {
  return t.status === 'completada';
}
