// Recuperación al arrancar el servidor: lo que estaba a medias cuando se cerró no puede seguir (sus procesos
// murieron), así que se marca `interrumpida` con el aviso «Reanudar». Al reanudar solo se relanzan los
// agentes que no terminaron (los terminados conservan su resultado en `oficina_agentes`).
// La planta 2 tiene `reanudarAuto`: sus tareas se devuelven aparte para que se reanuden solas cuando
// esté operativa (por ahora no lo está).

import type { TaskBus } from './bus';

export const MOTIVO_INTERRUPCION = 'El servidor se reinició con la tarea a medias. Pulsa «Reanudar» para seguir.';

export interface PlantaRecuperacion {
  id: string;
  operativa: boolean;
  reanudarAuto: boolean;
}

export interface ResultadoRecuperacion {
  /** Tareas que han pasado a `interrumpida`. */
  interrumpidas: string[];
  /** De esas, las de plantas operativas con `reanudarAuto` (el llamador las reanuda). */
  reanudarAuto: string[];
  /** Agentes que estaban en marcha o esperando y se han marcado como cancelados. */
  agentes: string[];
}

export function recuperarTareas(bus: TaskBus, plantas: PlantaRecuperacion[] = []): ResultadoRecuperacion {
  const res: ResultadoRecuperacion = { interrumpidas: [], reanudarAuto: [], agentes: [] };
  const porId = new Map(plantas.map((p) => [p.id, p]));
  for (const tarea of bus.store.tareas({ estados: ['ejecutando', 'esperando'], limite: 500 })) {
    for (const a of bus.store.agentesDeTarea(tarea.id)) {
      if (a.estado === 'ejecutando' || a.estado === 'esperando' || a.estado === 'pendiente') {
        bus.estadoAgente(a.id, 'cancelado', { error: 'interrumpido al reiniciar el servidor' }, 'interrumpido');
        res.agentes.push(a.id);
      }
    }
    bus.estadoTarea(tarea.id, 'interrumpida', { error: MOTIVO_INTERRUPCION }, 'reinicio del servidor');
    res.interrumpidas.push(tarea.id);
    const p = porId.get(tarea.planta);
    if (p?.operativa && p.reanudarAuto) res.reanudarAuto.push(tarea.id);
  }
  return res;
}
