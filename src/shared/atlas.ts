// Contrato de datos entre el servidor y la pantalla Atlas.

import type { Priority } from './types';

export interface AtlasTask {
  id: string;
  title: string;
  /** Fecha límite (YYYY-MM-DD) o null si no tiene. */
  date: string | null;
  time: string | null;
  priority: Priority;
  done: boolean;
  late: boolean;
}

export interface AtlasEvent {
  id: string;
  title: string;
  /** HH:MM en la zona del usuario; null si dura todo el dia. */
  time: string | null;
}

export interface AtlasProject {
  id: string;
  name: string;
  color: string;
  pct: number;
}

export interface AtlasAgent {
  id: string;
  /** Nombre visible: Claude, Codex, un subagente... */
  name: string;
  /** Frase de lo que esta haciendo ahora. */
  task: string;
  /** Si es un trabajador de la oficina: número del piso (pulsarlo abre la oficina en ese piso). */
  piso?: number;
  /** Necesita a Dani (permiso o pregunta). */
  alerta?: boolean;
}

/** Aviso de la oficina o de las terminales para Atlas: se dice en voz alta, se marca en el panel y va por Telegram. */
export interface AtlasNotice {
  id: string;
  tipo: 'ayuda' | 'terminado' | 'error';
  /** Piso de la oficina (avisos de la oficina). */
  piso?: number;
  /** Id de la terminal (avisos de la app de terminales, fase 7 paso 7). */
  terminal?: string;
  texto: string;
  at: string;
  /** Tarea de la oficina a la que se refiere (modo coordinador). */
  tareaId?: string;
  /** Nota del segundo cerebro con el resultado (para /cerebro?nota=…). */
  nota?: string;
  /** Documento web con el resultado. */
  web?: string;
}

export interface AtlasSnapshot {
  today: string;
  userName: string;
  tasks: AtlasTask[];
  events: AtlasEvent[];
  projects: AtlasProject[];
  stats: { done: number; total: number; next: string | null };
  /** Agentes y subagentes que se estan usando de verdad (reportados con scripts/atlas-agent.ts). Vacio si no hay ninguno. */
  agents: AtlasAgent[];
  /** Avisos recientes de la oficina sin ver (el más nuevo al final). */
  avisos: AtlasNotice[];
  /**
   * Fallos que siguen activos ahora mismo (trabajador de la oficina en error, piso con el chat en error,
   * terminal fallida). Mientras haya alguno, el cerebro de Atlas se queda en rojo; se vacía solo al resolverse.
   */
  fallos: AtlasFallo[];
}

/** Saldo real para el panel (GET /api/atlas/saldo). Nunca se manda al modelo de IA. */
export interface AtlasSaldo {
  total: number;
  moneda: string;
  /** Ingresos menos gastos de los últimos 7 días. */
  semana: number;
  gastosMes: number;
  /** Saldo al final de cada una de las últimas 8 semanas. */
  tendencia: number[];
  /** Fecha del saldo más reciente (YYYY-MM-DD). */
  fecha: string | null;
}

export interface AtlasFallo {
  /** `oficina:<piso>[:<trabajador>]` o `terminal:<id>`. */
  id: string;
  texto: string;
}

// --- Motor y chat (fase 4) ---

export interface AtlasChatMessage {
  id: string;
  /** user = Dani; atlas = respuesta; tool = linea corta de lo que hace (leer, ejecutar...). */
  from: 'user' | 'atlas' | 'tool';
  text: string;
  at: string;
  /** Por donde llego el mensaje de Dani. */
  source?: 'atlas' | 'telegram' | 'oficina';
  /** Resultado de una tarea de la oficina que se puede abrir (botón «Abrir»). */
  adjunto?: AtlasChatAttachment;
}

export interface AtlasChatAttachment {
  tipo: 'nota' | 'web';
  ruta: string;
  titulo: string;
  tareaId: string;
}

export interface AtlasPermissionRequest {
  id: string;
  tool: string;
  /** Frase en espanol de lo que quiere hacer. */
  summary: string;
  at: string;
  /** Id de la herramienta en el SDK (la oficina lo usa para saber qué personita lo pidió). */
  toolUseId?: string;
  /** Orden delicada: subir el piso a «todo» no la aprueba sola. */
  critico?: boolean;
}

/** off = motor parado (arranca con el primer mensaje); thinking = trabajando; waiting = esperando un permiso. */
export type AtlasEngineStatus = 'off' | 'idle' | 'thinking' | 'waiting' | 'error';

export interface AtlasChatState {
  status: AtlasEngineStatus;
  messages: AtlasChatMessage[];
  pending: AtlasPermissionRequest[];
  /** Coste estimado acumulado de la sesion (USD), como lo calcula Claude Code. */
  costUsd: number;
  error: string | null;
  /** Modelo que atiende ahora o, antes del primer mensaje, el predeterminado: id, por qué se eligió y desde cuándo (ISO). */
  modelo?: { id: string; motivo: string; desde: string };
  /** Cuota diaria de la cuenta de OpenRouter: agotada y hora de reinicio (ISO) si se conoce. */
  cuota?: { agotada: boolean; reinicio: string | null };
}
