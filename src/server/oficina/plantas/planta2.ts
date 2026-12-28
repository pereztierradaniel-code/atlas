// Planta 2 «Tareas automatizadas»: coordinador que guarda un checkpoint tras cada subtarea y, al
// arrancar el servidor, reanuda solo las tareas que se quedaron a medias.
// Mientras la planta no esté operativa (`operativa() === false`) no ejecuta nada.

import type { OfficeTask } from '@shared/oficina';
import type { TaskStore } from '../tareas/almacen';
import type { CoordinadorPlanta, ResultadoPlanta } from './coordinador';

export const PLANTA_2 = 'piso-2';

export interface Subtarea {
  id: string;
  instruccion: string;
}

/** Estado guardado en `oficina_tareas.checkpoint`: el plan y lo ya hecho. */
export interface CheckpointPlanta2 {
  subtareas: Subtarea[];
  /** id de subtarea → resultado. */
  hechas: Record<string, string>;
}

export interface OpcionesPlanta2 {
  store: TaskStore;
  /** Divide la tarea en subtareas (la llamará el motor con modelos gratuitos). Solo se llama una vez. */
  planificar(tarea: OfficeTask): Promise<Subtarea[]>;
  ejecutarSubtarea(tarea: OfficeTask, sub: Subtarea, previas: Record<string, string>): Promise<string>;
  /** La planta está activada. Por defecto, no. */
  operativa?: () => boolean;
}

function checkpointValido(c: unknown): c is CheckpointPlanta2 {
  if (!c || typeof c !== 'object') return false;
  const x = c as Partial<CheckpointPlanta2>;
  return Array.isArray(x.subtareas) && !!x.hechas && typeof x.hechas === 'object';
}

export class CoordinadorPlanta2 implements CoordinadorPlanta {
  readonly planta = PLANTA_2;
  private readonly operativa: () => boolean;

  constructor(private readonly o: OpcionesPlanta2) {
    this.operativa = o.operativa ?? (() => false);
  }

  ejecutar(tarea: OfficeTask): Promise<ResultadoPlanta> {
    return this.correr(tarea, null);
  }

  reanudar(tarea: OfficeTask, checkpoint: unknown): Promise<ResultadoPlanta> {
    return this.correr(tarea, checkpointValido(checkpoint) ? checkpoint : null);
  }

  /** Al arrancar: reanuda las tareas de la planta 2 que quedaron ejecutándose o interrumpidas. */
  async reanudarPendientes(): Promise<number> {
    if (!this.operativa()) return 0;
    const tareas = this.o.store.tareas({ planta: PLANTA_2, estados: ['ejecutando', 'interrumpida'] });
    let n = 0;
    for (const t of tareas.reverse()) {
      await this.reanudar(t, t.checkpoint);
      n++;
    }
    return n;
  }

  private async correr(tarea: OfficeTask, previo: CheckpointPlanta2 | null): Promise<ResultadoPlanta> {
    if (!this.operativa()) return { estado: 'desactivada' };
    const { store } = this.o;
    store.cambiarEstadoTarea(tarea.id, 'ejecutando');
    try {
      const cp: CheckpointPlanta2 = previo ?? { subtareas: await this.o.planificar(tarea), hechas: {} };
      if (!previo) store.actualizarTarea(tarea.id, { checkpoint: cp });
      for (const sub of cp.subtareas) {
        if (sub.id in cp.hechas) continue; // ya hecha antes de la interrupción
        const resultado = await this.o.ejecutarSubtarea(tarea, sub, cp.hechas);
        cp.hechas[sub.id] = resultado;
        store.actualizarTarea(tarea.id, { checkpoint: cp });
        store.registrarEvento(tarea.id, null, 'subtarea', sub.id);
      }
      const resumen = cp.subtareas.map((s) => cp.hechas[s.id]).join('\n').slice(0, 4000);
      store.cambiarEstadoTarea(tarea.id, 'terminada', { resumen });
      return { estado: 'terminada', resumen };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      // Interrumpida (no fallida): el checkpoint queda y se podrá reanudar.
      store.cambiarEstadoTarea(tarea.id, 'interrumpida', { error });
      return { estado: 'fallida', error };
    }
  }
}
