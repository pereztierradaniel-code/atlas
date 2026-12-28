// Guardado de los equipos de terminales y sus mensajes en SQLite (migración 8, fase 7 paso 8).
// Se guardan para poder seguir tras reiniciar la app; la salida de las terminales sigue solo en memoria.

import { randomUUID } from 'node:crypto';
import type { DB } from '../db/db';
import type { EntregaEquipo, EstadoEquipo, MensajeEquipo, TeamRun } from '@shared/equipo';

interface FilaEquipo {
  id: string;
  red_id: string;
  tarea: string;
  task_id: string | null;
  estado: EstadoEquipo;
  entregas: string;
  created_at: string;
  ended_at: string | null;
}

interface FilaMensaje {
  id: string;
  equipo_id: string;
  de: string;
  a: string;
  texto: string;
  leido: number;
  created_at: string;
}

function aRun(f: FilaEquipo): TeamRun {
  let entregas: EntregaEquipo[] = [];
  try {
    const v = JSON.parse(f.entregas) as unknown;
    if (Array.isArray(v)) entregas = v.filter((e): e is EntregaEquipo => !!e && typeof e.sesionId === 'string' && typeof e.texto === 'string' && typeof e.at === 'string');
  } catch {
    /* entregas rotas: se ven vacías */
  }
  return { id: f.id, redId: f.red_id, tarea: f.tarea, taskId: f.task_id, estado: f.estado, entregas, createdAt: f.created_at, endedAt: f.ended_at };
}

const aMensaje = (f: FilaMensaje): MensajeEquipo => ({ id: f.id, runId: f.equipo_id, de: f.de, a: f.a, texto: f.texto, leido: f.leido === 1, createdAt: f.created_at });

export class EquipoStore {
  constructor(private readonly db: DB, private readonly ahora: () => string = () => new Date().toISOString()) {}

  obtener(id: string): TeamRun | null {
    const f = this.db.prepare('SELECT * FROM terminal_equipos WHERE id = ?').get(id) as unknown as FilaEquipo | undefined;
    return f ? aRun(f) : null;
  }

  /** El equipo en curso de una red (o null). */
  enCurso(redId: string): TeamRun | null {
    const f = this.db.prepare("SELECT * FROM terminal_equipos WHERE red_id = ? AND estado = 'en-curso' ORDER BY created_at DESC LIMIT 1").get(redId) as unknown as FilaEquipo | undefined;
    return f ? aRun(f) : null;
  }

  /** El último equipo de una red, esté como esté. */
  ultimo(redId: string): TeamRun | null {
    const f = this.db.prepare('SELECT * FROM terminal_equipos WHERE red_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(redId) as unknown as FilaEquipo | undefined;
    return f ? aRun(f) : null;
  }

  crear(redId: string, tarea: string, taskId: string | null): TeamRun {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO terminal_equipos (id, red_id, tarea, task_id, estado, entregas, created_at) VALUES (?, ?, ?, ?, 'en-curso', '[]', ?)")
      .run(id, redId, tarea, taskId, this.ahora());
    return this.obtener(id)!;
  }

  terminar(id: string, estado: Exclude<EstadoEquipo, 'en-curso'>): TeamRun | null {
    this.db.prepare("UPDATE terminal_equipos SET estado = ?, ended_at = ? WHERE id = ? AND estado = 'en-curso'").run(estado, this.ahora(), id);
    return this.obtener(id);
  }

  /** Guarda (o sustituye) la entrega de una terminal. */
  entregar(id: string, sesionId: string, texto: string): TeamRun | null {
    const run = this.obtener(id);
    if (!run) return null;
    const entregas = [...run.entregas.filter((e) => e.sesionId !== sesionId), { sesionId, texto, at: this.ahora() }];
    this.db.prepare('UPDATE terminal_equipos SET entregas = ? WHERE id = ?').run(JSON.stringify(entregas), id);
    return this.obtener(id);
  }

  mensajes(runId: string): MensajeEquipo[] {
    return (this.db.prepare('SELECT * FROM terminal_mensajes WHERE equipo_id = ? ORDER BY created_at, rowid').all(runId) as unknown as FilaMensaje[]).map(aMensaje);
  }

  contarMensajes(runId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM terminal_mensajes WHERE equipo_id = ?').get(runId) as { n: number }).n;
  }

  enviar(runId: string, de: string, a: string, texto: string): MensajeEquipo {
    const id = randomUUID();
    this.db.prepare('INSERT INTO terminal_mensajes (id, equipo_id, de, a, texto, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, runId, de, a, texto, this.ahora());
    return aMensaje(this.db.prepare('SELECT * FROM terminal_mensajes WHERE id = ?').get(id) as unknown as FilaMensaje);
  }

  /** Devuelve los mensajes sin leer de una terminal (los más antiguos primero) y los marca como leídos. */
  leer(runId: string, a: string, max: number): { mensajes: MensajeEquipo[]; quedan: number } {
    const filas = this.db
      .prepare('SELECT * FROM terminal_mensajes WHERE equipo_id = ? AND a = ? AND leido = 0 ORDER BY created_at, rowid')
      .all(runId, a) as unknown as FilaMensaje[];
    const tomados = filas.slice(0, max);
    const marcar = this.db.prepare('UPDATE terminal_mensajes SET leido = 1 WHERE id = ?');
    for (const f of tomados) marcar.run(f.id);
    return { mensajes: tomados.map((f) => aMensaje({ ...f, leido: 1 })), quedan: filas.length - tomados.length };
  }

  sinLeer(runId: string, a: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM terminal_mensajes WHERE equipo_id = ? AND a = ? AND leido = 0').get(runId, a) as { n: number }).n;
  }
}
