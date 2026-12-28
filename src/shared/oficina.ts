// Tipos compartidos de la oficina de subagentes (fase 6 de Atlas).
import type { AtlasChatState } from './atlas';

/**
 * ligero = chat barato sin plugins (piso «apagado»); completo = Claude Code con toda la configuración;
 * coordinador = tarea delegada: el coordinador planifica y el servidor lanza los subagentes.
 */
export type FloorMode = 'ligero' | 'completo' | 'coordinador';

/** Salas de una planta (el piso 1 las tiene todas). */
export type RoomId = 'control' | 'reuniones' | 'principal' | 'archivador' | 'ordenador' | 'fumadores';

/** Estados que ve Dani en el centro de control. */
export type WorkerStatus = 'descansando' | 'trabajando' | 'esperando' | 'ayuda' | 'terminado' | 'error';

/** Tarea grande que tiene ocupado al piso. `investigacion` = tarea delegada en modo coordinador. */
export type FloorTask = 'ideas-negocio' | 'roast-room' | 'founder' | 'investigacion';

/** Aspecto fijo de una personita (lo dibuja la parte 3 con vectores). */
export interface WorkerLook {
  piel: string;
  pelo: 'corto' | 'largo' | 'rizado' | 'calvo' | 'coleta' | 'mono';
  colorPelo: string;
  ropa: 'camisa' | 'jersey' | 'chaqueta' | 'sudadera' | 'bata';
  colorRopa: string;
  accesorio: 'gafas' | 'auriculares' | 'corbata' | 'gorra' | 'pajarita' | 'ninguno';
}

export interface OfficeWorker {
  id: string;
  nombre: string;
  /** Etiqueta que va encima de la personita. */
  puesto: string;
  sala: RoomId;
  estado: WorkerStatus;
  /** Lo que hace ahora, en lenguaje sencillo. */
  actividad: string;
  /** Paso de la skill en el que está (o null). */
  paso: string | null;
  /** Desde cuándo está en este estado y sala (ISO). */
  desde: string;
  /** Últimas acciones en lenguaje sencillo (la más reciente al final). */
  acciones: string[];
  /** Tiene un permiso pendiente: se queda quieta con un «!» encima. */
  alerta: boolean;
  /** Personas de paso (las 7 de roast-room): desaparecen al acabar, sin memoria. */
  temporal: boolean;
  aspecto: WorkerLook;
  // --- Modo coordinador (todo opcional: las personitas de siempre no lo llevan) ---
  /** fijo = del equipo base; dinamico = creada para una tarea; skill = personita de una skill. */
  tipo?: 'fijo' | 'dinamico' | 'skill';
  /** Id del agente en `oficina_agentes`. */
  agenteId?: string;
  /** Modelo que usa (p. ej. «claude-haiku» u «or:<id>»). */
  modelo?: string;
  tareaId?: string;
  tareaTitulo?: string;
  /** Función dentro de la tarea (p. ej. «buscador de fuentes»). */
  rol?: string;
  /** Nombre del coordinador que la lanzó. */
  coordinador?: string;
  skill?: string;
  tokens?: number;
  /** Resultado (resumido) cuando termina. */
  resultado?: string;
  /** Avance estimado 0-100 (sin llamadas al modelo: estado, pasos y agentes terminados). */
  progreso?: number;
}

/** Estados de una tarea de la oficina (tabla `oficina_tareas`). */
export type OfficeTaskStatus = 'pendiente' | 'ejecutando' | 'esperando' | 'terminada' | 'fallida' | 'interrumpida' | 'cancelada';

/** De dónde llegó la tarea. */
export type OfficeTaskOrigin = 'atlas' | 'chat' | 'rutina' | 'automatizada';

/** Una tarea delegada a una planta (modo coordinador). */
export interface OfficeTask {
  id: string;
  planta: string;
  origen: OfficeTaskOrigin;
  /** Negocio de businessOS (null = solo cuenta en «Todos los negocios»). */
  negocio?: string | null;
  instruccion: string;
  textoOriginal: string | null;
  idemKey: string;
  estado: OfficeTaskStatus;
  modeloCoordinador: string | null;
  tokens: number;
  topeTokens: number | null;
  resumen: string | null;
  /** Ruta de la nota en el segundo cerebro (para /cerebro?nota=…). */
  nota: string | null;
  /** Documento web generado (si se pidió una web). */
  web: string | null;
  error: string | null;
  /** Estado guardado para reanudar (JSON libre). */
  checkpoint: unknown;
  atlasAvisado: boolean;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

/** Estados de un subagente (tabla `oficina_agentes`). `esperando` = dependencia real sin terminar. */
export type OfficeAgentStatus = 'pendiente' | 'esperando' | 'ejecutando' | 'terminado' | 'fallido' | 'cancelado';

/** Un subagente lanzado por el servidor para una tarea. */
export interface OfficeAgent {
  id: string;
  tareaId: string;
  rol: string;
  puesto: string | null;
  modelo: string;
  skill: string | null;
  estado: OfficeAgentStatus;
  dependeDe: string[];
  instruccion: string;
  resultado: string | null;
  tokensIn: number;
  tokensOut: number;
  coste: number;
  revisiones: number;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

/** Una línea del historial de una tarea o de un agente (tabla `oficina_eventos`). */
export interface OfficeTaskEvent {
  id: number;
  tareaId: string;
  agenteId: string | null;
  tipo: string;
  texto: string;
  at: string;
}

export interface FloorActivity {
  tarea: FloorTask | null;
  /** Fase en palabras (p. ej. «Paso 2/5 · Analista de clientes»). */
  fase: string;
  /** 0-100, rellena la barra de abajo. */
  progreso: number;
  /** Reproduciendo la grabación de demostración (no gasta tokens). */
  demo: boolean;
  workers: OfficeWorker[];
  /** Solo el estudio de vídeo: todo lo que espera a Dani, completo y con su hora. */
  pendientes?: PendienteEstudio[];
}

export interface PendienteEstudio {
  /** Estable y único: pieza, red y estado. */
  id: string;
  /** Trabajador que lo pide. */
  worker: string;
  /** `aprobar` se enseña solo en businessOS; un `fallo` avisa también en Atlas y Telegram. */
  tipo: 'aprobar' | 'fallo';
  texto: string;
  at: string;
  /** Sección de Vídeos del Dashboard donde se resuelve. */
  seccion: 'aprobar' | 'publicados';
}

export interface OfficeFloorInfo {
  id: string;
  numero: number;
  nombre: string;
  /** Pisos que aún no existen: se ven apagados en el edificio. */
  enObras: boolean;
  /** Otras formas de nombrar la planta (para delegar desde Atlas). */
  alias?: string[];
  /** Planta definida pero aún no operativa (2 y 3). */
  preparada?: boolean;
}

export interface OfficeFloorState extends OfficeFloorInfo {
  mode: FloorMode;
  /** null en los pisos en obras. */
  chat: AtlasChatState | null;
  /** null en los pisos en obras. */
  actividad: FloorActivity | null;
  /** Cuánto pregunta el piso (lo bloqueado sigue bloqueado en cualquier nivel). */
  nivel?: NivelPermiso;
  /** Última tarea del piso si quedó a medias y se puede reanudar. */
  reanudable?: { id: string; instruccion: string } | null;
}

/** preguntar = como siempre · medio = además escribe en su carpeta y el cerebro y consulta · todo = no pregunta. */
export const NIVELES_PERMISO = ['preguntar', 'medio', 'todo'] as const;
export type NivelPermiso = (typeof NIVELES_PERMISO)[number];

export interface OfficeState {
  floors: OfficeFloorState[];
}

/** Un informe del archivador (sin rutas del disco). */
export interface OfficeReport {
  /** Nombre del archivo sin «.md». */
  id: string;
  /** AAAA-MM-DD */
  fecha: string;
  ambito: string;
  /** Idea recomendada por el coordinador, si se conoce. */
  ganadora: string | null;
  /** Página privada en claude.ai. */
  web: string | null;
  /** Ruta de la nota dentro del segundo cerebro (para /cerebro?nota=…). */
  nota: string | null;
  /** Web local del informe (index.html), servida por la oficina con CSP. */
  documento?: string | null;
}

/** Un trabajador fijo del piso. `rol` es la etiqueta que la skill pone en cada encargo ([oficina:rol=…]). */
export interface WorkerConfig {
  id: string;
  nombre: string;
  puesto: string;
  aspecto: WorkerLook;
}

/** Equipo de Investigación (antes Start Up): el coordinador y los 4 agentes de ideas-negocio. */
export const STARTUP_TEAM: WorkerConfig[] = [
  { id: 'coordinador', nombre: 'Coordinador', puesto: 'Coordinador', aspecto: { piel: '#e0b48f', pelo: 'corto', colorPelo: '#2b2118', ropa: 'chaqueta', colorRopa: '#1f3a5f', accesorio: 'corbata' } },
  { id: 'buscador', nombre: 'Buscador', puesto: 'Buscador de oportunidades', aspecto: { piel: '#f1c9a5', pelo: 'rizado', colorPelo: '#8a4b22', ropa: 'sudadera', colorRopa: '#2f8f83', accesorio: 'auriculares' } },
  { id: 'clientes', nombre: 'Clientes', puesto: 'Analista de clientes', aspecto: { piel: '#c68a5e', pelo: 'coleta', colorPelo: '#141414', ropa: 'jersey', colorRopa: '#7a4fa3', accesorio: 'gafas' } },
  { id: 'viabilidad', nombre: 'Viabilidad', puesto: 'Analista de viabilidad', aspecto: { piel: '#8d5a3b', pelo: 'calvo', colorPelo: '#000000', ropa: 'camisa', colorRopa: '#c9d6e3', accesorio: 'pajarita' } },
  { id: 'critico', nombre: 'Crítico', puesto: 'Revisor crítico', aspecto: { piel: '#f3d6bd', pelo: 'largo', colorPelo: '#c9a15a', ropa: 'bata', colorRopa: '#e9eef2', accesorio: 'gafas' } },
];

/** Equipo del piso «Estudio de vídeo» (boceto aprobado por Dani el 22-12-2026). El primero es el coordinador. */
export const ESTUDIO_TEAM: WorkerConfig[] = [
  { id: 'coordinador', nombre: 'Dirección', puesto: 'Dirección del estudio', aspecto: { piel: '#e0b48f', pelo: 'mono', colorPelo: '#3b1f14', ropa: 'chaqueta', colorRopa: '#7c2d3f', accesorio: 'gafas' } },
  { id: 'cazatendencias', nombre: 'Cazatendencias', puesto: 'Cazatendencias', aspecto: { piel: '#8d5a3b', pelo: 'rizado', colorPelo: '#17110d', ropa: 'sudadera', colorRopa: '#d97706', accesorio: 'auriculares' } },
  { id: 'guion', nombre: 'Guion', puesto: 'Guion y ganchos', aspecto: { piel: '#f3d6bd', pelo: 'largo', colorPelo: '#a14a24', ropa: 'jersey', colorRopa: '#2f6f5e', accesorio: 'ninguno' } },
  { id: 'arte', nombre: 'Arte 3D', puesto: 'Arte 3D y cámara', aspecto: { piel: '#c68a5e', pelo: 'corto', colorPelo: '#5eead4', ropa: 'camisa', colorRopa: '#6d4bb0', accesorio: 'gorra' } },
  { id: 'sonido', nombre: 'Sonido y montaje', puesto: 'Voz, sonido y montaje', aspecto: { piel: '#f1c9a5', pelo: 'calvo', colorPelo: '#000000', ropa: 'sudadera', colorRopa: '#334155', accesorio: 'auriculares' } },
  { id: 'comunidad', nombre: 'Comunidad', puesto: 'Publicación y cifras', aspecto: { piel: '#b9774b', pelo: 'coleta', colorPelo: '#111111', ropa: 'jersey', colorRopa: '#db4c8a', accesorio: 'ninguno' } },
];
