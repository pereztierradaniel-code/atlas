// Almacén de las tareas de la oficina (modo coordinador): tablas `oficina_tareas`, `oficina_agentes`
// y `oficina_eventos` (migración 9). Solo SQL; los avisos en vivo los emite `bus.ts` después de escribir.

import { createHash, randomUUID } from 'node:crypto';
import type { DB } from '../../db/db';
import type {
  OfficeAgent,
  OfficeAgentStatus,
  OfficeTask,
  OfficeTaskEvent,
  OfficeTaskOrigin,
  OfficeTaskStatus,
} from '@shared/oficina';

export const ESTADOS_TAREA: OfficeTaskStatus[] = ['pendiente', 'ejecutando', 'esperando', 'terminada', 'fallida', 'interrumpida', 'cancelada'];
export const ESTADOS_AGENTE: OfficeAgentStatus[] = ['pendiente', 'esperando', 'ejecutando', 'terminado', 'fallido', 'cancelado'];

/** Estados en los que la tarea ya no sigue (se pone `ended_at`). */
const FINAL_TAREA = new Set<OfficeTaskStatus>(['terminada', 'fallida', 'cancelada', 'interrumpida']);
const FINAL_AGENTE = new Set<OfficeAgentStatus>(['terminado', 'fallido', 'cancelado']);

/** Minúsculas, sin tildes y con los espacios juntados: «  Investiga   el MERCADO » = «investiga el mercado». */
export function normalizarInstruccion(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Clave anti-duplicados: sha256(planta | instrucción normalizada | id del mensaje de Dani).
 * Los tres campos van como lista JSON para que un «|» dentro de uno no colisione con otra combinación.
 */
export function idemKey(planta: string, instruccion: string, mensajeId: string): string {
  return createHash('sha256').update(JSON.stringify([planta, normalizarInstruccion(instruccion), mensajeId])).digest('hex');
}

export interface NuevaTarea {
  planta: string;
  origen: OfficeTaskOrigin;
  instruccion: string;
  textoOriginal?: string | null;
  negocio?: string | null;
  /** Id del mensaje de Dani (o de la ejecución de la rutina). Se usa para la clave anti-duplicados. */
  mensajeId: string;
  modeloCoordinador?: string | null;
  topeTokens?: number | null;
}

export interface NuevoAgente {
  /** Si no se da, se genera. */
  id?: string;
  tareaId: string;
  rol: string;
  puesto?: string | null;
  modelo: string;
  skill?: string | null;
  estado?: OfficeAgentStatus;
  dependeDe?: string[];
  instruccion: string;
}

/** Campos que se pueden cambiar de una tarea (el estado va por `cambiarEstadoTarea`). */
export type CambiosTarea = Partial<Pick<OfficeTask, 'modeloCoordinador' | 'tokens' | 'topeTokens' | 'resumen' | 'nota' | 'web' | 'error' | 'checkpoint' | 'atlasAvisado'>>;
/** Campos que se pueden cambiar de un agente (el estado va por `cambiarEstadoAgente`). */
export type CambiosAgente = Partial<Pick<OfficeAgent, 'puesto' | 'modelo' | 'resultado' | 'tokensIn' | 'tokensOut' | 'coste' | 'revisiones' | 'error' | 'instruccion'>>;

const COLUMNAS_TAREA: Record<keyof CambiosTarea, string> = {
  modeloCoordinador: 'modelo_coordinador',
  tokens: 'tokens',
  topeTokens: 'tope_tokens',
  resumen: 'resumen',
  nota: 'nota',
  web: 'web',
  error: 'error',
  checkpoint: 'checkpoint',
  atlasAvisado: 'atlas_avisado',
};
const COLUMNAS_AGENTE: Record<keyof CambiosAgente, string> = {
  puesto: 'puesto',
  modelo: 'modelo',
  resultado: 'resultado',
  tokensIn: 'tokens_in',
  tokensOut: 'tokens_out',
  coste: 'coste',
  revisiones: 'revisiones',
  error: 'error',
  instruccion: 'instruccion',
};

type Fila = Record<string, unknown>;
type Valor = string | number | null;

function json(texto: unknown, porDefecto: unknown): unknown {
  if (typeof texto !== 'string') return porDefecto;
  try {
    return JSON.parse(texto);
  } catch {
    return porDefecto;
  }
}

function aTarea(r: Fila): OfficeTask {
  return {
    id: r.id as string,
    planta: r.planta as string,
    origen: r.origen as OfficeTaskOrigin,
    negocio: (r.negocio as string | null) ?? null,
    instruccion: r.instruccion as string,
    textoOriginal: (r.texto_original as string | null) ?? null,
    idemKey: r.idem_key as string,
    estado: r.estado as OfficeTaskStatus,
    modeloCoordinador: (r.modelo_coordinador as string | null) ?? null,
    tokens: Number(r.tokens),
    topeTokens: r.tope_tokens == null ? null : Number(r.tope_tokens),
    resumen: (r.resumen as string | null) ?? null,
    nota: (r.nota as string | null) ?? null,
    web: (r.web as string | null) ?? null,
    error: (r.error as string | null) ?? null,
    checkpoint: json(r.checkpoint, null),
    atlasAvisado: Number(r.atlas_avisado) === 1,
    createdAt: r.created_at as string,
    startedAt: (r.started_at as string | null) ?? null,
    endedAt: (r.ended_at as string | null) ?? null,
  };
}

function aAgente(r: Fila): OfficeAgent {
  const dep = json(r.depende_de, []);
  return {
    id: r.id as string,
    tareaId: r.tarea_id as string,
    rol: r.rol as string,
    puesto: (r.puesto as string | null) ?? null,
    modelo: r.modelo as string,
    skill: (r.skill as string | null) ?? null,
    estado: r.estado as OfficeAgentStatus,
    dependeDe: Array.isArray(dep) ? dep.map(String) : [],
    instruccion: r.instruccion as string,
    resultado: (r.resultado as string | null) ?? null,
    tokensIn: Number(r.tokens_in),
    tokensOut: Number(r.tokens_out),
    coste: Number(r.coste),
    revisiones: Number(r.revisiones),
    error: (r.error as string | null) ?? null,
    createdAt: r.created_at as string,
    startedAt: (r.started_at as string | null) ?? null,
    endedAt: (r.ended_at as string | null) ?? null,
  };
}

function aEvento(r: Fila): OfficeTaskEvent {
  return {
    id: Number(r.id),
    tareaId: r.tarea_id as string,
    agenteId: (r.agente_id as string | null) ?? null,
    tipo: r.tipo as string,
    texto: r.texto as string,
    at: r.at as string,
  };
}

/** Convierte un valor de cambio a lo que guarda SQLite. */
function valor(campo: string, v: unknown): Valor {
  if (v === undefined || v === null) return null;
  if (campo === 'checkpoint') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'string') return v;
  return JSON.stringify(v);
}

export class TaskStore {
  constructor(
    private readonly db: DB,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private iso(): string {
    return this.now().toISOString();
  }

  // --- Tareas ---

  /**
   * Crea la tarea, o devuelve la que ya existe con la misma clave anti-duplicados (`nueva: false`).
   * Un INSERT repetido nunca crea una segunda tarea.
   */
  crearTarea(t: NuevaTarea): { tarea: OfficeTask; nueva: boolean } {
    const instruccion = t.instruccion.trim();
    if (!instruccion) throw new Error('la instrucción está vacía');
    const key = idemKey(t.planta, instruccion, t.mensajeId);
    const res = this.db
      .prepare(
        `INSERT INTO oficina_tareas (id, planta, origen, instruccion, texto_original, idem_key, estado, modelo_coordinador, tope_tokens, created_at, negocio)
         VALUES (?, ?, ?, ?, ?, ?, 'pendiente', ?, ?, ?, ?)
         ON CONFLICT(idem_key) DO NOTHING`,
      )
      .run(randomUUID(), t.planta, t.origen, instruccion, t.textoOriginal ?? null, key, t.modeloCoordinador ?? null, t.topeTokens ?? null, this.iso(), t.negocio ?? null);
    const fila = this.db.prepare('SELECT * FROM oficina_tareas WHERE idem_key = ?').get(key) as Fila;
    return { tarea: aTarea(fila), nueva: Number(res.changes) > 0 };
  }

  tarea(id: string): OfficeTask | null {
    const r = this.db.prepare('SELECT * FROM oficina_tareas WHERE id = ?').get(id) as Fila | undefined;
    return r ? aTarea(r) : null;
  }

  /** Tareas de la más nueva a la más vieja. */
  tareas(filtro: { estados?: OfficeTaskStatus[]; planta?: string; limite?: number } = {}): OfficeTask[] {
    const donde: string[] = [];
    const args: Valor[] = [];
    if (filtro.estados?.length) {
      donde.push(`estado IN (${filtro.estados.map(() => '?').join(',')})`);
      args.push(...filtro.estados);
    }
    if (filtro.planta) {
      donde.push('planta = ?');
      args.push(filtro.planta);
    }
    const limite = Math.max(1, Math.min(filtro.limite ?? 100, 500));
    const sql = `SELECT * FROM oficina_tareas ${donde.length ? `WHERE ${donde.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC LIMIT ${limite}`;
    return (this.db.prepare(sql).all(...args) as Fila[]).map(aTarea);
  }

  /** Cambia el estado. Pone `started_at` al empezar a ejecutar (la primera vez) y `ended_at` al acabar. */
  cambiarEstadoTarea(id: string, estado: OfficeTaskStatus, cambios: CambiosTarea = {}): OfficeTask | null {
    if (!ESTADOS_TAREA.includes(estado)) throw new Error(`estado de tarea no válido: ${estado}`);
    const ahora = this.iso();
    const sets = ['estado = ?'];
    const args: Valor[] = [estado];
    if (estado === 'ejecutando') {
      sets.push('started_at = COALESCE(started_at, ?)', 'ended_at = NULL');
      args.push(ahora);
    } else if (FINAL_TAREA.has(estado)) {
      sets.push('ended_at = ?');
      args.push(ahora);
    }
    this.aplicar('oficina_tareas', id, sets, args, cambios, COLUMNAS_TAREA);
    return this.tarea(id);
  }

  actualizarTarea(id: string, cambios: CambiosTarea): OfficeTask | null {
    this.aplicar('oficina_tareas', id, [], [], cambios, COLUMNAS_TAREA);
    return this.tarea(id);
  }

  /** Suma tokens gastados a la tarea y devuelve el total. */
  sumarTokens(id: string, n: number): number {
    this.db.prepare('UPDATE oficina_tareas SET tokens = tokens + ? WHERE id = ?').run(Math.max(0, Math.round(n)), id);
    return this.tarea(id)?.tokens ?? 0;
  }

  // --- Agentes ---

  crearAgente(a: NuevoAgente): OfficeAgent {
    const id = a.id ?? randomUUID();
    this.db
      .prepare(
        `INSERT INTO oficina_agentes (id, tarea_id, rol, puesto, modelo, skill, estado, depende_de, instruccion, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, a.tareaId, a.rol, a.puesto ?? null, a.modelo, a.skill ?? null, a.estado ?? 'pendiente', JSON.stringify(a.dependeDe ?? []), a.instruccion, this.iso());
    return this.agente(id)!;
  }

  agente(id: string): OfficeAgent | null {
    const r = this.db.prepare('SELECT * FROM oficina_agentes WHERE id = ?').get(id) as Fila | undefined;
    return r ? aAgente(r) : null;
  }

  /** Agentes de una tarea en el orden en que se crearon. */
  agentesDeTarea(tareaId: string): OfficeAgent[] {
    return (this.db.prepare('SELECT * FROM oficina_agentes WHERE tarea_id = ? ORDER BY created_at, rowid').all(tareaId) as Fila[]).map(aAgente);
  }

  cambiarEstadoAgente(id: string, estado: OfficeAgentStatus, cambios: CambiosAgente = {}): OfficeAgent | null {
    if (!ESTADOS_AGENTE.includes(estado)) throw new Error(`estado de agente no válido: ${estado}`);
    const ahora = this.iso();
    const sets = ['estado = ?'];
    const args: Valor[] = [estado];
    if (estado === 'ejecutando') {
      sets.push('started_at = COALESCE(started_at, ?)', 'ended_at = NULL');
      args.push(ahora);
    } else if (FINAL_AGENTE.has(estado)) {
      sets.push('ended_at = ?');
      args.push(ahora);
    }
    this.aplicar('oficina_agentes', id, sets, args, cambios, COLUMNAS_AGENTE);
    return this.agente(id);
  }

  actualizarAgente(id: string, cambios: CambiosAgente): OfficeAgent | null {
    this.aplicar('oficina_agentes', id, [], [], cambios, COLUMNAS_AGENTE);
    return this.agente(id);
  }

  // --- Eventos (historial) ---

  registrarEvento(tareaId: string, agenteId: string | null, tipo: string, texto = ''): OfficeTaskEvent {
    const res = this.db
      .prepare('INSERT INTO oficina_eventos (tarea_id, agente_id, tipo, texto, at) VALUES (?, ?, ?, ?, ?)')
      .run(tareaId, agenteId, tipo, texto, this.iso());
    return aEvento(this.db.prepare('SELECT * FROM oficina_eventos WHERE id = ?').get(Number(res.lastInsertRowid)) as Fila);
  }

  /** Historial en orden (el más viejo primero). Con `agenteId`, solo el de ese agente. */
  eventos(tareaId: string, opts: { agenteId?: string; limite?: number } = {}): OfficeTaskEvent[] {
    const limite = Math.max(1, Math.min(opts.limite ?? 1000, 5000));
    const filas = opts.agenteId
      ? this.db.prepare(`SELECT * FROM oficina_eventos WHERE tarea_id = ? AND agente_id = ? ORDER BY id LIMIT ${limite}`).all(tareaId, opts.agenteId)
      : this.db.prepare(`SELECT * FROM oficina_eventos WHERE tarea_id = ? ORDER BY id LIMIT ${limite}`).all(tareaId);
    return (filas as Fila[]).map(aEvento);
  }

  private aplicar<K extends string>(tabla: string, id: string, sets: string[], args: Valor[], cambios: Partial<Record<K, unknown>>, columnas: Record<K, string>): void {
    for (const [campo, v] of Object.entries(cambios) as [K, unknown][]) {
      const col = columnas[campo];
      if (!col || v === undefined) continue; // solo columnas conocidas: nada de SQL con nombres de fuera
      sets.push(`${col} = ?`);
      args.push(valor(campo, v));
    }
    if (!sets.length) return;
    this.db.prepare(`UPDATE ${tabla} SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
  }
}
