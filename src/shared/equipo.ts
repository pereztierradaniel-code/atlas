// Equipo de terminales (fase 7 de Atlas, paso 8): una red recibe una tarea y sus terminales se escriben
// siguiendo las líneas, con el MCP local «equipo». La capa 1 coordina (recibe la tarea) y la última entrega
// el resultado; el equipo termina cuando entregan todas las terminales de la última capa.
// Aquí solo hay tipos y lógica pura (servidor e interfaz).

import type { NodoRed, RedTerminales } from './redes';

export const MAX_TAREA_EQUIPO = 4000;
export const MAX_MENSAJE_EQUIPO = 8000;
export const MAX_ENTREGA_EQUIPO = 16000;
/** Mensajes que devuelve una llamada a leer_mensajes. */
export const MAX_MENSAJES_LEIDOS = 20;
/** Mensajes que guarda un equipo; al pasarse, no se aceptan más (evita bucles entre terminales). */
export const MAX_MENSAJES_EQUIPO = 500;

export type EstadoEquipo = 'en-curso' | 'entregado' | 'detenido';
export type RolEquipo = 'coordinador' | 'miembro' | 'entrega' | 'solo';

export interface EntregaEquipo {
  sesionId: string;
  texto: string;
  at: string;
}

/** Una tarea encargada a una red. Solo puede haber una en curso por red. */
export interface TeamRun {
  id: string;
  redId: string;
  tarea: string;
  /** Tarea del dashboard vinculada (opcional). */
  taskId: string | null;
  estado: EstadoEquipo;
  entregas: EntregaEquipo[];
  createdAt: string;
  endedAt: string | null;
}

export interface MensajeEquipo {
  id: string;
  runId: string;
  /** Terminal que escribe y terminal que recibe. */
  de: string;
  a: string;
  texto: string;
  leido: boolean;
  createdAt: string;
}

/** Estado de cada miembro dentro del equipo (aparte del estado de su terminal). */
export interface TeamMember {
  nodoId: string;
  sesionId: string;
  capa: number;
  rol: RolEquipo;
  /** Mensajes que le han llegado y aún no ha leído. */
  sinLeer: number;
  enviados: number;
  entregado: boolean;
}

export interface EquipoDeRed {
  run: TeamRun;
  miembros: TeamMember[];
}

/** Evento que el servidor manda a la interfaz cada vez que pasa un mensaje (la línea se ilumina). */
export interface MensajeVisto {
  redId: string;
  /** Nodos de la red. */
  de: string;
  a: string;
  at: string;
}

export const limpiarTexto = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '';

export function nodoDeSesion(red: RedTerminales, sesionId: string): NodoRed | null {
  return red.nodos.find((n) => n.sesionId === sesionId) ?? null;
}

const ultimaCapa = (red: RedTerminales) => red.nodos.reduce((m, n) => Math.max(m, n.capa), 0);

export function rolDe(red: RedTerminales, nodo: NodoRed): RolEquipo {
  const ultima = ultimaCapa(red);
  if (ultima === 0) return 'solo';
  if (nodo.capa === 0) return 'coordinador';
  return nodo.capa === ultima ? 'entrega' : 'miembro';
}

/** Terminales a las que puede escribir un nodo (siguiendo las líneas, en orden y sin huecos vacíos). */
export function destinosDe(red: RedTerminales, nodoId: string): string[] {
  const ids = new Set<string>();
  for (const l of red.lineas) {
    if (l.de === nodoId) ids.add(l.a);
    else if (l.doble && l.a === nodoId) ids.add(l.de);
  }
  return red.nodos.filter((n) => ids.has(n.id) && n.sesionId).map((n) => n.sesionId!);
}

/** Terminales que pueden escribir a un nodo. */
export function origenesDe(red: RedTerminales, nodoId: string): string[] {
  const ids = new Set<string>();
  for (const l of red.lineas) {
    if (l.a === nodoId) ids.add(l.de);
    else if (l.doble && l.de === nodoId) ids.add(l.a);
  }
  return red.nodos.filter((n) => ids.has(n.id) && n.sesionId).map((n) => n.sesionId!);
}

export function puedeEscribir(red: RedTerminales, deSesion: string, aSesion: string): boolean {
  const de = nodoDeSesion(red, deSesion);
  return !!de && deSesion !== aSesion && destinosDe(red, de.id).includes(aSesion);
}

/** Terminales que tienen que entregar para que el equipo termine (las de la última capa, si hay más de una capa). */
export function quienesEntregan(red: RedTerminales): string[] {
  const ultima = ultimaCapa(red);
  return red.nodos.filter((n) => n.capa === ultima && n.sesionId).map((n) => n.sesionId!);
}

export function coordinadores(red: RedTerminales): string[] {
  return red.nodos.filter((n) => n.capa === 0 && n.sesionId).map((n) => n.sesionId!);
}

export function miembrosDe(red: RedTerminales, run: TeamRun, mensajes: readonly MensajeEquipo[]): TeamMember[] {
  return red.nodos
    .filter((n) => n.sesionId)
    .map((n) => {
      const s = n.sesionId!;
      return {
        nodoId: n.id,
        sesionId: s,
        capa: n.capa,
        rol: rolDe(red, n),
        sinLeer: mensajes.filter((m) => m.a === s && !m.leido).length,
        enviados: mensajes.filter((m) => m.de === s).length,
        entregado: run.entregas.some((e) => e.sesionId === s),
      };
    });
}

export const NOMBRE_ROL: Record<RolEquipo, string> = {
  coordinador: 'coordinadora',
  miembro: 'miembro',
  entrega: 'entrega',
  solo: 'única',
};

export const NOMBRE_ESTADO_EQUIPO: Record<EstadoEquipo, string> = {
  'en-curso': 'En curso',
  entregado: 'Entregado',
  detenido: 'Detenido',
};

/**
 * Mientras un equipo trabaja, la forma de la red (nodos, capas, terminales y líneas) no puede cambiar: de ella
 * salen los permisos de escritura y quién entrega. Mover nodos o renombrar la red sí se puede.
 */
export function mismaForma(a: Pick<RedTerminales, 'nodos' | 'lineas'>, b: Pick<RedTerminales, 'nodos' | 'lineas'>): boolean {
  const nodo = (r: Pick<RedTerminales, 'nodos'>) => r.nodos.map((n) => `${n.id}:${n.capa}:${n.sesionId ?? '-'}`).sort().join('|');
  const linea = (r: Pick<RedTerminales, 'lineas'>) => r.lineas.map((l) => (l.doble ? [l.de, l.a].sort().join('<>') : `${l.de}>${l.a}`)).sort().join('|');
  return nodo(a) === nodo(b) && linea(a) === linea(b);
}
