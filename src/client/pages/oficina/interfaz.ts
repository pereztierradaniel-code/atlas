// Lógica pura de la interfaz de la oficina (parte 5): centro de control, barra de progreso y rutas del chat.
// Sin React, para poder probarla.

import type { AtlasChatState } from '@shared/atlas';
import type { FloorTask, OfficeFloorState, OfficeState, OfficeTaskEvent, OfficeWorker, RoomId, WorkerStatus } from '@shared/oficina';

export const ESTADOS: WorkerStatus[] = ['descansando', 'trabajando', 'esperando', 'ayuda', 'terminado', 'error'];

/** Orden en el centro de control: primero lo que pide atención. */
const PRIORIDAD: Record<WorkerStatus, number> = { ayuda: 0, error: 0, trabajando: 1, esperando: 2, terminado: 3, descansando: 4 };

export interface FilaTrabajador {
  id: string;
  puesto: string;
  estado: WorkerStatus;
  actividad: string;
  sala: RoomId;
  temporal: boolean;
  /** Avance estimado 0-100 (null = sin estimación, p. ej. descansando). */
  progreso: number | null;
}

export interface FilaPiso {
  id: string;
  numero: number;
  nombre: string;
  enObras: boolean;
  trabajadores: FilaTrabajador[];
  cuenta: Record<WorkerStatus, number>;
}

const cero = (): Record<WorkerStatus, number> => ({ descansando: 0, trabajando: 0, esperando: 0, ayuda: 0, terminado: 0, error: 0 });

/** Lista de todos los trabajadores por piso con su estado (de arriba abajo, como el edificio). */
export function centroDeControl(state: OfficeState): FilaPiso[] {
  return [...state.floors]
    .sort((a, b) => b.numero - a.numero)
    .map((f) => {
      const cuenta = cero();
      const trabajadores = (f.actividad?.workers ?? [])
        .map((w) => {
          cuenta[w.estado]++;
          const progreso = typeof w.progreso === 'number' && Number.isFinite(w.progreso) ? Math.max(0, Math.min(100, Math.round(w.progreso))) : w.estado === 'terminado' ? 100 : null;
          return { id: w.id, puesto: w.puesto, estado: w.estado, actividad: w.actividad, sala: w.sala, temporal: w.temporal, progreso };
        })
        .sort((a, b) => PRIORIDAD[a.estado] - PRIORIDAD[b.estado] || Number(a.temporal) - Number(b.temporal));
      return { id: f.id, numero: f.numero, nombre: f.nombre, enObras: f.enObras, trabajadores, cuenta };
    });
}

const NOMBRE_TAREA: Record<FloorTask, string> = { 'ideas-negocio': 'Ideas de negocio', 'roast-room': 'Roast room', founder: 'Simulación de negocio', investigacion: 'Investigación' };

export interface DatosBarra {
  piso: string;
  proyecto: string;
  /** Tarea y fase en palabras. */
  fase: string;
  /** 0-100 */
  progreso: number;
  hora: string;
  /** Algún trabajador necesita ayuda (la barra se pone roja). */
  ayuda: boolean;
}

/** Lo que enseña la barra gruesa de abajo. */
export function datosBarra(piso: OfficeFloorState, ahora: Date): DatosBarra {
  const a = piso.actividad;
  // El estudio de vídeo no tiene «tarea» de la oficina, pero sí avance propio.
  const progreso = a ? Math.max(0, Math.min(100, Math.round(a.progreso))) : 0;
  const tarea = a?.tarea ? NOMBRE_TAREA[a.tarea] : null;
  const fase = piso.enObras ? 'En obras' : tarea ? [tarea, a?.fase].filter(Boolean).join(' · ') : a?.fase || 'Piso apagado';
  return {
    piso: `Piso ${piso.numero}`,
    proyecto: piso.enObras ? 'Sin proyecto' : piso.nombre,
    fase,
    progreso,
    hora: `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`,
    ayuda: !!a?.workers.some((w) => w.estado === 'ayuda'),
  };
}

export type AccionPiso = 'chat' | 'encargar' | 'nivel' |'permission' | 'stop' | 'reset' | 'informes';

/** Límites del chat del piso: el chat normal (modo ligero) y lo que se encarga al equipo. */
export const MAX_CHAT = 4000;
export const MAX_ENCARGO = 20_000;

/** Ruta del servidor para una acción del piso (el id va codificado). */
export function rutaPiso(floorId: string, accion: AccionPiso): string {
  return `/api/oficina/${encodeURIComponent(floorId)}/${accion}`;
}

/** Salas que se pulsan para abrir un panel. */
export const SALAS_PANEL: Partial<Record<RoomId, 'control' | 'archivo'>> = { control: 'control', archivador: 'archivo' };

/** Chat de ejemplo (vista previa sin servidor). */
export const CHAT_EJEMPLO: AtlasChatState = {
  status: 'idle',
  costUsd: 0,
  error: null,
  pending: [],
  messages: [
    { id: 'e1', from: 'user', text: '/ideas-negocio ocio en Lugo', at: '2026-11-13T09:00:00.000Z', source: 'oficina' },
    { id: 'e2', from: 'tool', text: 'Usa la skill ideas-negocio', at: '2026-11-13T09:00:05.000Z' },
    { id: 'e3', from: 'atlas', text: 'Empiezo. El buscador ya está mirando qué falta en Lugo; te aviso si necesito algo.', at: '2026-11-13T09:00:09.000Z' },
  ],
};

/** El piso acepta mensajes: existe, no está en obras, hay servidor y no está reproduciendo una demostración. */
export function puedeEscribir(piso: OfficeFloorState, ejemplo: boolean): boolean {
  return !ejemplo && !piso.enObras && !piso.actividad?.demo;
}

/** Filas de «Detalles del agente» del resumen: solo las que tienen dato (las personitas de siempre no llevan ninguna). */
export function detallesAgente(w: OfficeWorker): [etiqueta: string, valor: string][] {
  const tipo = w.tipo === 'dinamico' ? 'Agente creado para la tarea' : w.tipo === 'skill' ? 'Personita de una skill' : null;
  const filas: [string, string | undefined | null][] = [
    ['Tipo', tipo],
    ['Modelo', w.modelo],
    ['Tarea', w.tareaTitulo],
    ['Función', w.rol],
    ['Coordinador', w.coordinador],
    ['Skill', w.skill],
    ['Tokens', w.tokens ? w.tokens.toLocaleString('es-ES') : null],
  ];
  return filas.filter((f): f is [string, string] => !!f[1]);
}

/** Respuesta de `GET /api/oficina/agentes/:id` (todo opcional: se lee con tolerancia). */
export interface HistorialAgente {
  agente?: { resultado?: string | null };
  tarea?: { nota?: string | null } | null;
  eventos?: OfficeTaskEvent[];
}

/** Historial completo en líneas «hora · texto» (la más reciente arriba) y el resultado si lo trae. */
export function lineasHistorial(h: HistorialAgente): { hora: string; texto: string }[] {
  return [...(h.eventos ?? [])]
    .sort((a, b) => b.id - a.id)
    .map((e) => {
      const d = new Date(e.at);
      const hora = Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      return { hora, texto: e.texto || e.tipo.replace(/^estado:/, 'Pasa a ') };
    });
}

/** Ruta de la nota en el cerebro para el enlace del resultado. */
export function rutaNota(nota: string): string {
  return `/cerebro?nota=${encodeURIComponent(nota)}`;
}
