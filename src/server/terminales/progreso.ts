// Porcentaje de cada terminal de Claude Code sin gastar tokens: se lee su lista de tareas de la transcripción
// que la propia CLI escribe en ~/.claude/projects/<carpeta>/<id de la conversación>.jsonl (el gestor arranca
// Claude con --session-id, así que el id se conoce). Se entienden TodoWrite (lista entera), el plan de Claude
// de escritorio (mcp__ccd_turn__update_plan) y las tareas nuevas (TaskCreate/TaskUpdate, ids 1, 2, 3…).
// No hace falta ningún hook ni tocar la configuración del usuario. Solo se leen las líneas que interesan.

import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ProgresoTareas } from '@shared/terminales';

type EstadoTarea = 'pending' | 'in_progress' | 'completed';
interface Tarea {
  contenido: string;
  estado: EstadoTarea;
}

const ES_COMMIT = /\bcommit/i;
/** «git commit», también con opciones antes (git -C ruta commit …). */
const GIT_COMMIT = /\bgit(?:\s+(?:-C\s+(?:"[^"]*"|\S+)|-c\s+\S+|--\S+))*\s+commit\b/i;
/** Solo se analizan las líneas que pueden cambiar algo (las transcripciones pesan varios MB). */
const PISTA = /"(?:TodoWrite|TaskCreate|TaskUpdate|mcp__ccd_turn__update_plan|Bash|PowerShell)"/;

function estadoValido(v: unknown): EstadoTarea | null {
  return v === 'pending' || v === 'in_progress' || v === 'completed' ? v : null;
}

/** Sigue la lista de tareas de una transcripción, trozo a trozo (los trozos pueden cortar líneas). */
export class SeguidorTareas {
  private tareas = new Map<string, Tarea>();
  private siguienteId = 1;
  private commitHecho = false;
  /** Llamadas a «git commit» cuyo resultado aún no ha llegado (solo cuenta si no falla). */
  private commitsPendientes = new Set<string>();
  private resto = '';

  alimentar(trozo: string): void {
    const texto = this.resto + trozo;
    const lineas = texto.split('\n');
    this.resto = lineas.pop() ?? '';
    for (const l of lineas) this.linea(l);
  }

  /** Procesa también la última línea aunque no acabe en salto (lectura de un texto completo). */
  terminar(): void {
    if (this.resto) this.linea(this.resto);
    this.resto = '';
  }

  private linea(l: string): void {
    if (!PISTA.test(l) && !(this.commitsPendientes.size && l.includes('"tool_result"'))) return;
    let j: { isSidechain?: unknown; message?: { content?: unknown } };
    try {
      j = JSON.parse(l);
    } catch {
      return;
    }
    if (j.isSidechain === true || !Array.isArray(j.message?.content)) return;
    for (const b of j.message.content as { type?: unknown; id?: unknown; name?: unknown; input?: unknown; tool_use_id?: unknown; is_error?: unknown }[]) {
      if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string' && this.commitsPendientes.delete(b.tool_use_id)) {
        if (b.is_error !== true) this.commitHecho = true;
        continue;
      }
      if (b?.type !== 'tool_use' || typeof b.name !== 'string' || !b.input || typeof b.input !== 'object') continue;
      this.herramienta(b.name, b.input as Record<string, unknown>, typeof b.id === 'string' ? b.id : null);
    }
  }

  private herramienta(nombre: string, input: Record<string, unknown>, id: string | null): void {
    switch (nombre) {
      case 'TodoWrite':
        return this.listaEntera(input.todos);
      case 'mcp__ccd_turn__update_plan':
        return this.listaEntera(input.items);
      case 'TaskCreate': {
        const asunto = typeof input.subject === 'string' ? input.subject : '';
        // Si todo lo anterior ya estaba hecho, empieza una lista nueva.
        if (this.tareas.size && [...this.tareas.values()].every((t) => t.estado === 'completed')) this.nuevaLista();
        this.tareas.set(String(this.siguienteId++), { contenido: asunto, estado: 'pending' });
        return;
      }
      case 'TaskUpdate': {
        const t = this.tareas.get(String(input.taskId ?? ''));
        if (!t) return;
        if (input.status === 'deleted') this.tareas.delete(String(input.taskId));
        else {
          t.estado = estadoValido(input.status) ?? t.estado;
          if (typeof input.subject === 'string') t.contenido = input.subject;
        }
        return;
      }
      case 'Bash':
      case 'PowerShell':
        if (typeof input.command !== 'string' || !GIT_COMMIT.test(input.command)) return;
        // Cuenta cuando llega su resultado sin error (sin id, se da por hecho).
        if (id) this.commitsPendientes.add(id);
        else this.commitHecho = true;
        return;
    }
  }

  private nuevaLista(): void {
    this.tareas = new Map();
    this.commitHecho = false;
  }

  private listaEntera(lista: unknown): void {
    if (!Array.isArray(lista)) return;
    const tareas = new Map<string, Tarea>();
    lista.forEach((t: { content?: unknown; status?: unknown }, i) => {
      const estado = estadoValido(t?.status);
      if (estado) tareas.set(String(i), { contenido: typeof t.content === 'string' ? t.content : '', estado });
    });
    // Una lista sin nada hecho es una lista que empieza: los commits de antes no cuentan.
    if (![...tareas.values()].some((t) => t.estado === 'completed')) this.commitHecho = false;
    this.tareas = tareas;
  }

  progreso(): ProgresoTareas | null {
    const lista = [...this.tareas.values()];
    if (!lista.length) return null;
    const hechas = lista.filter((t) => t.estado === 'completed');
    const faltan = lista.filter((t) => t.estado !== 'completed');
    const commit = this.commitHecho || hechas.some((t) => ES_COMMIT.test(t.contenido));
    const soloFaltaCommit = (faltan.length === 1 && ES_COMMIT.test(faltan[0]!.contenido)) || (faltan.length === 0 && !commit);
    const actual = lista.find((t) => t.estado === 'in_progress') ?? faltan[0] ?? null;
    return {
      total: lista.length,
      completadas: hechas.length,
      porcentaje: Math.round((hechas.length / lista.length) * 100),
      actual: actual?.contenido.slice(0, 200) || null,
      soloFaltaCommit,
    };
  }
}

export function progresoDeTranscripcion(texto: string): ProgresoTareas | null {
  const s = new SeguidorTareas();
  s.alimentar(texto);
  s.terminar();
  return s.progreso();
}

/** Carpeta donde Claude Code guarda las transcripciones (respeta CLAUDE_CONFIG_DIR). */
export function carpetaTranscripciones(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
}

const ID_VALIDO = /^[A-Za-z0-9_-]{8,80}$/;
const BUSCAR_CADA_MS = 10_000;
const TROZO = 1024 * 1024;
/** Bytes que se leen como mucho en cada vuelta: un historial grande se lee en varias, sin bloquear el servidor. */
const MAX_POR_VUELTA = 4 * 1024 * 1024;

interface Seguida {
  archivo: string | null;
  buscado: number;
  leido: number;
  posicion: number;
  seguidor: SeguidorTareas;
  /** Un carácter UTF-8 puede quedar partido entre dos lecturas. */
  dec: TextDecoder;
  ultimo: ProgresoTareas | null;
}

/** Lee la transcripción de cada conversación de forma incremental (solo los bytes nuevos) y con pausa. */
export class LectorProgreso {
  private readonly seguidas = new Map<string, Seguida>();
  private readonly carpeta: string;
  private readonly ahora: () => number;
  private readonly cadaMs: number;
  private readonly maxPorVuelta: number;

  constructor(op: { carpeta?: string; ahora?: () => number; cadaMs?: number; maxPorVuelta?: number } = {}) {
    this.carpeta = op.carpeta ?? carpetaTranscripciones();
    this.ahora = op.ahora ?? Date.now;
    this.cadaMs = op.cadaMs ?? 2000;
    this.maxPorVuelta = op.maxPorVuelta ?? MAX_POR_VUELTA;
  }

  de(idConversacion: string): ProgresoTareas | null {
    if (!ID_VALIDO.test(idConversacion)) return null;
    const ahora = this.ahora();
    let s = this.seguidas.get(idConversacion);
    if (!s) {
      s = { archivo: null, buscado: -Infinity, leido: -Infinity, posicion: 0, seguidor: new SeguidorTareas(), dec: new TextDecoder('utf-8'), ultimo: null };
      this.seguidas.set(idConversacion, s);
    }
    if (!s.archivo) {
      if (ahora - s.buscado < BUSCAR_CADA_MS) return s.ultimo;
      s.buscado = ahora;
      s.archivo = this.buscar(idConversacion);
      if (!s.archivo) return null;
    } else if (ahora - s.leido < this.cadaMs) return s.ultimo;
    s.leido = ahora;
    this.leerNuevo(s);
    s.ultimo = s.seguidor.progreso();
    return s.ultimo;
  }

  olvidar(idConversacion: string): void {
    this.seguidas.delete(idConversacion);
  }

  private buscar(id: string): string | null {
    let carpetas: string[];
    try {
      carpetas = readdirSync(this.carpeta, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      return null;
    }
    for (const c of carpetas) {
      const f = join(this.carpeta, c, `${id}.jsonl`);
      if (existsSync(f)) return f;
    }
    return null;
  }

  private leerNuevo(s: Seguida): void {
    let fd: number | null = null;
    try {
      const tam = statSync(s.archivo!).size;
      if (tam < s.posicion) {
        // El archivo se ha recortado o rehecho: se vuelve a leer entero.
        s.posicion = 0;
        s.seguidor = new SeguidorTareas();
        s.dec = new TextDecoder('utf-8');
      }
      if (tam === s.posicion) return;
      fd = openSync(s.archivo!, 'r');
      const hasta = Math.min(tam, s.posicion + this.maxPorVuelta);
      const buf = Buffer.alloc(Math.min(TROZO, hasta - s.posicion));
      while (s.posicion < hasta) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, hasta - s.posicion), s.posicion);
        if (n <= 0) break;
        s.posicion += n;
        s.seguidor.alimentar(s.dec.decode(buf.subarray(0, n), { stream: true }));
      }
    } catch {
      /* archivo borrado o bloqueado: se reintenta en la próxima vuelta */
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }
}
