// Guardado de las sesiones de terminal en SQLite (tabla terminal_sessions, migración 6).
// Solo datos de la sesión: nunca la salida (va en un búfer en memoria, paso 3) ni secretos.

import { randomUUID } from 'node:crypto';
import type { DB } from '../db/db';
import { leerPerfilGuardado } from './perfiles';
import {
  ESTADOS_FINALES,
  MAX_NOMBRE,
  MAX_SESIONES,
  botonPorId,
  type Esfuerzo,
  type PerfilCarga,
  type TerminalMode,
  type TerminalSession,
  type TerminalStatus,
} from '@shared/terminales';

interface Fila {
  id: string;
  nombre: string;
  proveedor: TerminalSession['proveedor'];
  boton_id: string;
  modelo: string | null;
  esfuerzo: Esfuerzo | null;
  carpeta: string;
  worktree: string | null;
  cli_session_id: string | null;
  perfil: string | null;
  modo: TerminalMode;
  task_id: string | null;
  rol: string | null;
  estado: TerminalStatus;
  cols: number;
  rows: number;
  exit_code: number | null;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
}

const aSesion = (f: Fila): TerminalSession => ({
  id: f.id,
  nombre: f.nombre,
  proveedor: f.proveedor,
  botonId: f.boton_id,
  modelo: f.modelo,
  esfuerzo: f.esfuerzo,
  carpeta: f.carpeta,
  worktree: f.worktree,
  cliSessionId: f.cli_session_id,
  perfil: leerPerfilGuardado(f.perfil),
  modo: f.modo,
  taskId: f.task_id,
  rol: f.rol,
  estado: f.estado,
  cols: f.cols,
  rows: f.rows,
  exitCode: f.exit_code,
  createdAt: f.created_at,
  updatedAt: f.updated_at,
  endedAt: f.ended_at,
});

/** Lo que el rol tenía bloqueado al crear la terminal. */
export interface LimitesRol {
  deSuplentes: boolean;
  prohibidas: string[];
  permitidas: string[] | null;
}

export interface NuevaSesion {
  botonId: string;
  /** Ya comprobado con esfuerzoValido. */
  esfuerzo?: Esfuerzo | null;
  /** Carpeta YA validada con validarCarpeta. */
  carpeta: string;
  nombre?: string;
  modo?: TerminalMode;
  taskId?: string | null;
  /** Rol ya comprobado en la carpeta. */
  rol?: string | null;
  rolLimites?: LimitesRol | null;
  /** Perfil ya normalizado (normalizarPerfil). null = completo. */
  perfil?: PerfilCarga | null;
  cliSessionId?: string | null;
  cols?: number;
  rows?: number;
}

/** Nombre limpio: sin saltos ni caracteres de control, recortado a 60. */
export function limpiarNombre(txt: unknown, porDefecto: string): string {
  const s = typeof txt === 'string' ? txt.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return (s || porDefecto).slice(0, MAX_NOMBRE);
}

const medida = (n: unknown, min: number, max: number, def: number) =>
  typeof n === 'number' && Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : def;

export class TerminalStore {
  constructor(private readonly db: DB, private readonly ahora: () => string = () => new Date().toISOString()) {}

  listar(): TerminalSession[] {
    return (this.db.prepare('SELECT * FROM terminal_sessions ORDER BY created_at DESC').all() as unknown as Fila[]).map(aSesion);
  }

  obtener(id: string): TerminalSession | null {
    const f = this.db.prepare('SELECT * FROM terminal_sessions WHERE id = ?').get(id) as unknown as Fila | undefined;
    return f ? aSesion(f) : null;
  }

  /** Sesiones cuyo proceso sigue (o debería seguir) vivo. */
  vivas(): TerminalSession[] {
    const marcas = ESTADOS_FINALES.map(() => '?').join(',');
    return (this.db.prepare(`SELECT * FROM terminal_sessions WHERE estado NOT IN (${marcas}) ORDER BY created_at`).all(...ESTADOS_FINALES) as unknown as Fila[]).map(aSesion);
  }

  crear(n: NuevaSesion): TerminalSession {
    const boton = botonPorId(n.botonId);
    if (!boton) throw new Error(`Botón de terminal desconocido: ${n.botonId}`);
    if (this.vivas().length >= MAX_SESIONES) throw new Error(`Ya hay ${MAX_SESIONES} terminales abiertas: cierra alguna antes.`);
    const t = this.ahora();
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO terminal_sessions (id, nombre, proveedor, boton_id, modelo, esfuerzo, carpeta, cli_session_id, perfil, modo, task_id, rol, rol_limites, estado, cols, rows, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'iniciando', ?, ?, ?, ?)`,
      )
      .run(
        id,
        limpiarNombre(n.nombre, boton.etiqueta),
        boton.proveedor,
        boton.id,
        boton.modelo ?? null,
        n.esfuerzo ?? null,
        n.carpeta,
        n.cliSessionId ?? null,
        n.perfil ? JSON.stringify(n.perfil) : null,
        n.modo ?? 'independiente',
        n.taskId ?? null,
        n.rol ?? null,
        n.rolLimites ? JSON.stringify(n.rolLimites) : null,
        medida(n.cols, 20, 500, 120),
        medida(n.rows, 5, 200, 30),
        t,
        t,
      );
    return this.obtener(id)!;
  }

  limitesDeRol(id: string): LimitesRol | null {
    const f = this.db.prepare('SELECT rol_limites FROM terminal_sessions WHERE id = ?').get(id) as unknown as { rol_limites: string | null } | undefined;
    return f?.rol_limites ? (JSON.parse(f.rol_limites) as LimitesRol) : null;
  }

  private cambiar(id: string, campos: Record<string, string | number | null>): TerminalSession | null {
    const claves = Object.keys(campos);
    const sets = [...claves.map((k) => `${k} = ?`), 'updated_at = ?'].join(', ');
    const r = this.db.prepare(`UPDATE terminal_sessions SET ${sets} WHERE id = ?`).run(...claves.map((k) => campos[k]!), this.ahora(), id);
    return r.changes ? this.obtener(id) : null;
  }

  estado(id: string, estado: TerminalStatus, exitCode?: number | null): TerminalSession | null {
    const final = ESTADOS_FINALES.includes(estado);
    return this.cambiar(id, {
      estado,
      ended_at: final ? this.ahora() : null,
      exit_code: exitCode ?? null,
    });
  }

  renombrar(id: string, nombre: unknown): TerminalSession | null {
    const actual = this.obtener(id);
    return actual ? this.cambiar(id, { nombre: limpiarNombre(nombre, actual.nombre) }) : null;
  }

  ponerCliSessionId(id: string, cliId: string): TerminalSession | null {
    return this.cambiar(id, { cli_session_id: cliId.slice(0, 100) });
  }

  /** Vincula (o desvincula con null) una tarea del dashboard (paso 7). */
  ponerTarea(id: string, taskId: string | null): TerminalSession | null {
    return this.cambiar(id, { task_id: taskId });
  }

  ponerWorktree(id: string, ruta: string | null): TerminalSession | null {
    return this.cambiar(id, { worktree: ruta });
  }

  medidas(id: string, cols: number, rows: number): TerminalSession | null {
    return this.cambiar(id, { cols: medida(cols, 20, 500, 120), rows: medida(rows, 3, 200, 30) });
  }

  /** Al arrancar el servidor: lo que figuraba vivo ya no tiene proceso → «perdida» (con botón Reanudar). */
  marcarPerdidas(): number {
    const ids = this.vivas().map((s) => s.id);
    for (const id of ids) this.estado(id, 'perdida');
    return ids.length;
  }

  borrar(id: string): boolean {
    return this.db.prepare('DELETE FROM terminal_sessions WHERE id = ?').run(id).changes > 0;
  }
}
