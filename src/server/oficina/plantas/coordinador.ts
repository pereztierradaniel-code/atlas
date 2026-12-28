// Contrato de un coordinador de planta (plantas 2 y 3, preparadas pero desactivadas).
// Quien lo implemente recibe una tarea ya guardada en `oficina_tareas` y la lleva hasta el final.
// El checkpoint es JSON libre guardado en la propia tarea: con él, `reanudar` sigue donde se quedó.

import type { OfficeTask } from '@shared/oficina';

export interface ResultadoPlanta {
  estado: 'terminada' | 'fallida' | 'desactivada';
  resumen?: string;
  error?: string;
}

export interface CoordinadorPlanta {
  /** Planta a la que atiende (id del registro). */
  readonly planta: string;
  ejecutar(tarea: OfficeTask): Promise<ResultadoPlanta>;
  /** Sigue una tarea interrumpida desde su último checkpoint. */
  reanudar(tarea: OfficeTask, checkpoint: unknown): Promise<ResultadoPlanta>;
}
