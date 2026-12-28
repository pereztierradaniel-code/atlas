// Escenas de ejemplo para ver el dibujo sin servidor ni tokens (vista previa y pruebas).
// Con el servidor en marcha manda el estado real de /api/oficina/stream.

import { ESTUDIO_TEAM, STARTUP_TEAM, type FloorActivity, type OfficeWorker, type RoomId, type WorkerLook, type WorkerStatus } from '@shared/oficina';

export type EscenaId = 'apagado' | 'cadena' | 'reunion' | 'archivo' | 'simulacion' | 'roast';

export const ESCENAS: { id: EscenaId; nombre: string }[] = [
  { id: 'apagado', nombre: 'Piso apagado' },
  { id: 'cadena', nombre: 'Trabajo en cadena' },
  { id: 'reunion', nombre: 'Reunión final' },
  { id: 'archivo', nombre: 'Informe al archivador' },
  { id: 'simulacion', nombre: 'Simulación de negocio' },
  { id: 'roast', nombre: 'Roast room' },
];

const DESDE = '2026-11-12T22:00:00.000Z';

type Parte = [sala: RoomId, estado: WorkerStatus, actividad: string, alerta?: boolean];
/** Lo que enseña el resumen al pulsar una personita. */
type Detalle = Partial<Pick<OfficeWorker, 'paso' | 'acciones'>>;

function equipo(por: (id: string) => Parte, detalle: (id: string) => Detalle = () => ({})): OfficeWorker[] {
  return STARTUP_TEAM.map((t) => {
    const [sala, estado, actividad, alerta = false] = por(t.id);
    return { id: t.id, nombre: t.nombre, puesto: t.puesto, sala, estado, actividad, paso: null, desde: DESDE, acciones: [], alerta, temporal: false, aspecto: t.aspecto, ...detalle(t.id) };
  });
}

const CADENA: Record<string, Detalle> = {
  buscador: { paso: 'Paso 1/5 · Buscador de oportunidades', acciones: ['Lee su libreta', 'Busca en internet', 'Abre una web: reddit.com', 'Abre una web: producthunt.com', 'Entrega su informe'] },
  clientes: { paso: 'Paso 2/5 · Analista de clientes', acciones: ['Lee su libreta', 'Lee el informe del buscador', 'Busca en internet', 'Abre una web: trustpilot.com', 'Busca en internet'] },
  viabilidad: { paso: 'Paso 3/5 · Analista de viabilidad', acciones: ['Lee su libreta', 'Pide permiso para abrir una web'] },
  coordinador: { paso: 'Paso 2/5 · Analista de clientes', acciones: ['Prepara el encargo', 'Guarda el informe de buscador de oportunidades', 'Encarga el análisis de clientes'] },
};
const REUNION: Detalle = { paso: 'Paso 5/5 · Reunión final', acciones: ['Entrega su informe', 'Va a la sala de reuniones', 'Compara las ideas con el equipo'] };

const PIEL = ['#f3d6bd', '#c68a5e', '#8d5a3b', '#e0b48f', '#f1c9a5', '#a8714a', '#c68a5e'];
const PELO: WorkerLook['pelo'][] = ['mono', 'corto', 'rizado', 'largo', 'calvo', 'coleta', 'corto'];
const COLOR_PELO = ['#141414', '#b3412c', '#2b2118', '#c9a15a', '#000000', '#8a4b22', '#9aa3ab'];
const ROPA: WorkerLook['ropa'][] = ['chaqueta', 'sudadera', 'camisa', 'jersey', 'chaqueta', 'jersey', 'camisa'];
const COLOR_ROPA = ['#b5543c', '#4c6b2f', '#c99a2e', '#3f4a5a', '#7a4fa3', '#2f8f83', '#1f3a5f'];
const ACCESORIO: WorkerLook['accesorio'][] = ['ninguno', 'gorra', 'gafas', 'ninguno', 'pajarita', 'auriculares', 'gafas'];

function jurado(): OfficeWorker[] {
  return PIEL.map((piel, i) => ({
    id: `roast-${i + 1}`,
    nombre: `Jurado ${i + 1}`,
    puesto: 'Roast room',
    sala: 'reuniones',
    estado: 'trabajando',
    actividad: 'Opina sobre la idea',
    paso: 'Roast room',
    desde: DESDE,
    acciones: [],
    alerta: false,
    temporal: true,
    aspecto: { piel, pelo: PELO[i]!, colorPelo: COLOR_PELO[i]!, ropa: ROPA[i]!, colorRopa: COLOR_ROPA[i]!, accesorio: ACCESORIO[i]! },
  }));
}

/** `desde`: momento en que empieza la escena (para el «lleva…» del resumen). */
export function escena(id: EscenaId, desde: string = DESDE): FloorActivity {
  const base = escenaBase(id);
  return desde === DESDE ? base : { ...base, workers: base.workers.map((w) => ({ ...w, desde })) };
}

function escenaBase(id: EscenaId): FloorActivity {
  switch (id) {
    case 'apagado':
      return { tarea: null, fase: 'Piso apagado', progreso: 0, demo: true, workers: equipo(() => ['fumadores', 'descansando', 'Descansa']) };
    case 'cadena':
      return {
        tarea: 'ideas-negocio',
        fase: 'Paso 2/5 · Analista de clientes',
        progreso: 20,
        demo: true,
        workers: equipo((w) =>
          w === 'clientes'
            ? ['principal', 'trabajando', 'Busca en internet']
            : w === 'buscador'
              ? ['principal', 'terminado', 'Ha terminado su parte']
              : w === 'viabilidad'
                ? ['principal', 'esperando', 'Espera su turno', true]
                : ['principal', 'esperando', 'Espera su turno'],
          (w) => CADENA[w] ?? {},
        ),
      };
    case 'reunion':
      return { tarea: 'ideas-negocio', fase: 'Paso 5/5 · Reunión final', progreso: 80, demo: true, workers: equipo(() => ['reuniones', 'trabajando', 'Compara y cierra el informe'], () => REUNION) };
    case 'archivo':
      return {
        tarea: 'ideas-negocio',
        fase: 'Informe al archivador',
        progreso: 100,
        demo: true,
        workers: equipo(
          (w) => (w === 'coordinador' ? ['archivador', 'trabajando', 'Guarda el informe en el archivador'] : ['principal', 'terminado', 'Ha terminado su parte']),
          (w) => (w === 'coordinador' ? { paso: 'Paso 5/5 · Informe final', acciones: ['Cierra el informe con el equipo', 'Rellena la web', 'Lleva el informe al archivador'] } : {}),
        ),
      };
    case 'simulacion':
      return {
        tarea: 'founder',
        fase: 'Simulación de negocio',
        progreso: 50,
        demo: true,
        workers: equipo((w) => (w === 'coordinador' ? ['ordenador', 'trabajando', 'Simulación de negocio'] : ['fumadores', 'descansando', 'Descansa'])),
      };
    case 'roast':
      return {
        tarea: 'roast-room',
        fase: 'Roast room',
        progreso: 50,
        demo: true,
        workers: [...equipo((w) => (w === 'coordinador' ? ['reuniones', 'trabajando', 'Dirige el roast room'] : ['fumadores', 'descansando', 'Descansa'])), ...jurado()],
      };
  }
}

/** Ejemplo del estudio de vídeo: en reposo con «Piso apagado»; si no, montando un vídeo con otro por aprobar. */
export function escenaEstudio(id: EscenaId, desde: string = DESDE): FloorActivity {
  const HACE: Record<string, [WorkerStatus, string]> = id === 'apagado' ? {} : { sonido: ['trabajando', 'Graba y monta «La sexta prenda»'], guion: ['ayuda', 'Aprueba gancho y guion de «La Santa Compaña»'] };
  return {
    tarea: null,
    fase: id === 'apagado' ? 'En reposo' : 'Vídeo · 4/4 grabación y montaje',
    progreso: id === 'apagado' ? 0 : 75,
    demo: true,
    workers: ESTUDIO_TEAM.map((t) => {
      const [estado, actividad] = HACE[t.id] ?? ['descansando', 'Descansa'];
      return { ...t, sala: 'principal', estado, actividad, paso: null, desde, acciones: [], alerta: false, temporal: false };
    }),
  };
}
