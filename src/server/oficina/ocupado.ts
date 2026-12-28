// El coordinador ocupado fuera de las skills: en modo ligero o completo (o con una skill que la máquina no
// anima), mientras el piso piensa o espera un permiso la personita del coordinador no puede salir descansando.
// Puro y sin tokens: solo mira el estado del chat y la última acción que ya apuntó la máquina.

import type { AtlasEngineStatus } from '@shared/atlas';
import type { FloorActivity, FloorMode, WorkerStatus } from '@shared/oficina';

const COORD = 'coordinador';

/** Devuelve `base` tal cual si no hay nada que cambiar; si no, una copia con el coordinador trabajando. */
export function coordinadorOcupado(base: FloorActivity, status: AtlasEngineStatus, mode: FloorMode): FloorActivity {
  if (base.demo || (status !== 'thinking' && status !== 'waiting')) return base;
  const c = base.workers.find((w) => w.id === COORD);
  // Solo se toca si nadie lo está moviendo ya (la máquina de skills o el modo coordinador).
  if (!c || c.estado !== 'descansando') return base;
  const ultima = c.acciones.at(-1);
  const actividad = ultima ?? (mode === 'completo' ? 'Trabaja con toda su configuración' : 'Piensa la respuesta');
  const estado: WorkerStatus = status === 'waiting' && c.alerta ? 'ayuda' : 'trabajando';
  return {
    ...base,
    workers: base.workers.map((w) => (w.id === COORD ? { ...w, acciones: [...w.acciones], sala: 'principal' as const, estado, actividad } : w)),
  };
}
