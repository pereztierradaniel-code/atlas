// Tiempo medido en terminales: mientras una terminal con tarea está trabajando, su registro se alarga.
import type { Repo } from '../db/repo';
import type { TimeEntry } from '@shared/types';
import type { AppContext } from '../context';
import { TerminalManager } from './gestor';
import { TerminalStore } from './sesiones';

const NOTA = 'Medido en terminales';
const HUECO_MS = 2 * 60_000; // pausas más cortas cuentan como el mismo tramo
const PASO_MS = 30_000; // no escribir en la base en cada vuelta del reloj
const MIRAR_MS = 5_000; // el reloj de las terminales da varias vueltas por segundo: basta con mirar cada 5 s

export function apuntarTrabajo(entries: Repo<TimeEntry>, task: { id: string; projectId: string | null }, now: number): void {
  const propios = entries.list({ where: ['task_id = ?'], params: [task.id] });
  if (propios.some((e) => e.end === null)) return; // ya cuenta el cronómetro
  const tramo = propios.find((e) => e.note === NOTA && now - Date.parse(e.end!) <= HUECO_MS);
  if (tramo) {
    if (now - Date.parse(tramo.end!) >= PASO_MS) entries.update(tramo.id, { end: new Date(now).toISOString() });
    return;
  }
  entries.insert({
    start: new Date(now - 1000).toISOString(),
    end: new Date(now).toISOString(),
    category: 'trabajo',
    projectId: task.projectId,
    taskId: task.id,
    device: null,
    app: null,
    origin: 'manual',
    note: NOTA,
  });
}

/** Lo que llama el gestor en cada vuelta mientras una terminal con tarea trabaja. Las completadas no suman. */
export function medidorDeTrabajo(ctx: AppContext, ahora: () => number = Date.now): (taskId: string) => void {
  const visto = new Map<string, number>();
  return (taskId) => {
    const now = ahora();
    if (now - (visto.get(taskId) ?? -Infinity) < MIRAR_MS) return;
    visto.set(taskId, now);
    const t = ctx.repos.tasks.get(taskId);
    if (t && t.status !== 'completada') apuntarTrabajo(ctx.repos.timeEntries, t, now);
  };
}

/** Gestor de terminales del servidor, con el tiempo de las tareas conectado. Único sitio donde se monta. */
export function crearGestorTerminales(ctx: AppContext): TerminalManager {
  return new TerminalManager({ store: new TerminalStore(ctx.db), raices: ctx.config.terminalesRaices, trabajo: medidorDeTrabajo(ctx) });
}
