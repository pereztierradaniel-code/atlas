// Actividad de la arana en tiempo real: sigue el .jsonl que escribe scripts/spider-hook.mjs
// (un evento por linea) y avisa a los suscriptores de cada linea nueva.
// Un solo lector (fs.watch + sondeo de respaldo) por archivo, compartido por todos los clientes;
// se para al irse el ultimo. Solo lee los bytes anadidos y aguanta truncados y rotaciones.

import { watch, type FSWatcher } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';

export type SpiderKind = 'read' | 'write' | 'search';

export interface SpiderEvent {
  ts: string;
  kind: SpiderKind;
  /** Ruta relativa a la boveda con '/' ('' es la raiz en las busquedas). */
  path: string;
  tool: string;
}

const KINDS = new Set<string>(['read', 'write', 'search']);
const MAX_PATH = 500;
/** Eventos que se guardan para el historial inicial. */
const BACKLOG = 30;
/** Bytes del final del archivo que se leen para el historial inicial. */
const BACKLOG_BYTES = 256 * 1024;
/** Una linea sin '\n' mas larga que esto se descarta (no viene del hook). */
const MAX_PARTIAL = 64 * 1024;
/** Bytes que se leen como mucho en cada vuelta; si se acumulan mas, se salta al final. */
const MAX_READ = 1024 * 1024;
/** Caracteres de control (incluidos \0 y DEL): nunca en una ruta. */
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Nombre de herramienta: solo letras y guion bajo (Read, Edit, Grep...). */
const TOOL = /^[A-Za-z_]{1,32}$/;

/** Valida una linea del .jsonl. Devuelve null si esta mal formada o no cumple el contrato. */
export function parseActivityLine(raw: string): SpiderEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { ts, kind, path, tool } = v as Record<string, unknown>;
  if (typeof kind !== 'string' || !KINDS.has(kind)) return null;
  if (typeof path !== 'string' || path.length >= MAX_PATH || CONTROL.test(path) || path.includes('\\')) return null;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.split('/').includes('..')) return null;
  if (typeof tool !== 'string' || !TOOL.test(tool)) return null;
  if (typeof ts !== 'string' || ts.length > 40 || Number.isNaN(Date.parse(ts))) return null;
  return { ts, kind: kind as SpiderKind, path, tool };
}

const sameEvent = (a: SpiderEvent, b: SpiderEvent) => a.ts === b.ts && a.kind === b.kind && a.path === b.path && a.tool === b.tool;

export interface ActivityFeed {
  /** Se suscribe a los eventos nuevos; arranca el lector si es el primero. Devuelve la baja. */
  subscribe(listener: (ev: SpiderEvent) => void): () => void;
  /** Se resuelve cuando el historial inicial esta cargado. */
  ready(): Promise<void>;
  /** Ultimos eventos (como mucho 30). */
  recent(n?: number): SpiderEvent[];
  /** true mientras hay vigilante y sondeo activos. */
  readonly running: boolean;
}

export function createActivityFeed(file: string, opts: { pollMs?: number } = {}): ActivityFeed {
  const pollMs = opts.pollMs ?? 1000;
  const listeners = new Set<(ev: SpiderEvent) => void>();
  let recent: SpiderEvent[] = [];
  let offset = 0;
  let ino: number | null = null;
  let partial = Buffer.alloc(0);
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let loading: Promise<void> = Promise.resolve();
  let reading = false;
  let again = false;
  /** Tras un truncado o rotacion: no se repiten eventos ya conocidos hasta leer datos nuevos. */
  let resync = false;
  /** Cambia en cada arranque y parada: un arranque anterior que termina tarde no crea otro vigilante. */
  let generation = 0;

  const remember = (ev: SpiderEvent) => {
    recent.push(ev);
    if (recent.length > BACKLOG) recent = recent.slice(-BACKLOG);
  };

  const emit = (ev: SpiderEvent) => {
    remember(ev);
    for (const l of listeners) {
      try {
        l(ev);
      } catch {
        /* un suscriptor que falla no corta a los demas */
      }
    }
  };

  /** Lee los bytes [from, to) del archivo. */
  const readRange = async (from: number, to: number): Promise<Buffer> => {
    const fh = await open(file, 'r');
    try {
      const buf = Buffer.alloc(to - from);
      let got = 0;
      while (got < buf.length) {
        const { bytesRead } = await fh.read(buf, got, buf.length - got, from + got);
        if (!bytesRead) break;
        got += bytesRead;
      }
      return buf.subarray(0, got);
    } finally {
      await fh.close();
    }
  };

  /** Separa las lineas completas y guarda el resto para la siguiente lectura. */
  const splitLines = (chunk: Buffer): string[] => {
    const data = partial.length ? Buffer.concat([partial, chunk]) : chunk;
    const end = data.lastIndexOf(0x0a);
    if (end < 0) {
      partial = data.length > MAX_PARTIAL ? Buffer.alloc(0) : Buffer.from(data);
      return [];
    }
    partial = Buffer.from(data.subarray(end + 1));
    if (partial.length > MAX_PARTIAL) partial = Buffer.alloc(0);
    return data.subarray(0, end).toString('utf8').split('\n');
  };

  /** Historial inicial: las ultimas lineas validas del final del archivo. */
  const load = async () => {
    recent = [];
    partial = Buffer.alloc(0);
    offset = 0;
    ino = null;
    const st = await stat(file).catch(() => null);
    if (!st?.isFile()) return;
    const from = Math.max(0, st.size - BACKLOG_BYTES);
    const buf = await readRange(from, st.size).catch(() => null);
    if (!buf) return;
    let lines = splitLines(buf);
    // Si no se empezo por el principio, la primera linea puede estar cortada.
    if (from > 0) lines = lines.slice(1);
    for (const l of lines) {
      const ev = parseActivityLine(l);
      if (ev) remember(ev);
    }
    offset = from + buf.length;
    ino = st.ino;
  };

  /** Lee lo anadido desde la ultima vez. Si el archivo encoge o se sustituye, vuelve a empezar. */
  const check = async () => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      do {
        again = false;
        const st = await stat(file).catch(() => null);
        if (!st?.isFile()) {
          offset = 0;
          partial = Buffer.alloc(0);
          ino = null;
          resync = true;
          continue;
        }
        if (st.size < offset || (ino !== null && st.ino !== ino)) {
          // Truncado o rotado (el hook recorta reescribiendo el archivo): se relee desde el principio
          // y solo se emiten los eventos posteriores al ultimo conocido, sin repetir ninguno.
          offset = 0;
          partial = Buffer.alloc(0);
          resync = true;
        }
        ino = st.ino;
        if (st.size === offset) continue;
        // Como mucho 1 MB por vuelta: si el salto es mayor, solo se lee la cola (como el historial).
        let cut = false;
        if (st.size - offset > MAX_READ) {
          offset = st.size - BACKLOG_BYTES;
          partial = Buffer.alloc(0);
          resync = true;
          cut = true;
        }
        const buf = await readRange(offset, st.size);
        offset += buf.length;
        const last = recent.at(-1);
        const known = resync;
        resync = false;
        let lines = splitLines(buf);
        // La primera linea tras el salto puede estar cortada.
        if (cut) lines = lines.slice(1);
        for (const l of lines) {
          const ev = parseActivityLine(l);
          if (!ev) continue;
          if (known && last && (ev.ts < last.ts || recent.some((r) => sameEvent(r, ev)))) continue;
          emit(ev);
        }
      } while (again);
    } catch {
      /* archivo bloqueado o borrado a mitad: se reintenta en el siguiente aviso */
    } finally {
      reading = false;
    }
  };

  const start = () => {
    const gen = ++generation;
    loading = load().catch(() => {});
    void loading.then(() => {
      if (gen !== generation || !listeners.size || timer) return;
      timer = setInterval(() => void check(), pollMs);
      timer.unref?.();
      // Se vigila la carpeta y no el archivo: asi tambien se ve si se crea, se borra o se rota.
      try {
        const name = basename(file);
        watcher = watch(dirname(file), { persistent: false }, (_ev, f) => {
          if (!f || f.toString() === name) void check();
        });
        watcher.on('error', () => {
          watcher?.close();
          watcher = null;
        });
      } catch {
        watcher = null; // sin carpeta todavia: basta el sondeo
      }
      void check();
    });
  };

  const stop = () => {
    generation++;
    if (timer) clearInterval(timer);
    timer = null;
    watcher?.close();
    watcher = null;
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        if (!listeners.delete(listener)) return;
        if (!listeners.size) stop();
      };
    },
    ready: () => loading,
    recent: (n = BACKLOG) => recent.slice(-Math.max(0, Math.min(n, BACKLOG))),
    get running() {
      return timer !== null;
    },
  };
}

const feeds = new Map<string, ActivityFeed>();

/** Lector compartido por archivo: todos los clientes SSE usan el mismo vigilante. */
export function activityFeed(file: string): ActivityFeed {
  const key = resolve(file);
  let feed = feeds.get(key);
  if (!feed) {
    feed = createActivityFeed(key);
    feeds.set(key, feed);
  }
  return feed;
}
