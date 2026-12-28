// Copias de seguridad de la base de datos.
// - VACUUM INTO genera una copia coherente aunque la app este escribiendo.
// - La copia se escribe en un .tmp, se verifica (PRAGMA quick_check) y solo entonces
//   recibe su nombre definitivo: nunca queda un archivo a medias con nombre de copia.
// - Se replica en las carpetas espejo (p. ej. otro disco) y se conservan las N mas
//   recientes de cada tipo (auto y manual por separado, para que las manuales no
//   desplacen a las diarias).
// - Programacion: al arrancar, si la ultima copia tiene mas de 20 h, y despues se
//   comprueba cada hora; asi hay una copia diaria aunque el PC haya estado apagado.

import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './context';

const PREFIX = 'personal-os-';
// personal-os-auto-2026-10-22T08-15-30Z.db, con -2, -3... si coinciden en el mismo segundo.
// Las copias antiguas no llevan tipo (personal-os-2026-...Z.db) y cuentan como automaticas.
const NAME_RE = /^personal-os-(?:(auto|manual)-)?(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)(?:-(\d+))?\.db$/;

export interface BackupFile {
  name: string;
  size: number;
  createdAt: string;
}

export interface BackupResult {
  file: string;
  size: number;
  createdAt: string;
  reason: 'auto' | 'manual';
  mirrors: { dir: string; ok: boolean; error: string | null }[];
}

export interface BackupStatus {
  last: BackupResult | null;
  lastError: { at: string; message: string } | null;
  dir: string;
  mirrors: string[];
  keep: number;
  files: BackupFile[];
}

function stamp(d: Date): string {
  // 2026-10-22T08-15-30Z: ordenable y valido como nombre de archivo en Windows.
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
}

function parseName(name: string): { reason: BackupResult['reason']; stamp: string; seq: number } | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  return { reason: (m[1] as BackupResult['reason'] | undefined) ?? 'auto', stamp: m[2]!, seq: Number(m[3] ?? 1) };
}

/** Copias de la carpeta, de la mas reciente a la mas antigua. */
export function listBackups(dir: string): BackupFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, parsed: parseName(name) }))
    .filter((f): f is { name: string; parsed: NonNullable<ReturnType<typeof parseName>> } => f.parsed !== null)
    .sort((a, b) => b.parsed.stamp.localeCompare(a.parsed.stamp) || b.parsed.seq - a.parsed.seq)
    .flatMap(({ name }) => {
      try {
        const st = statSync(join(dir, name));
        return [{ name, size: st.size, createdAt: st.mtime.toISOString() }];
      } catch {
        return [];
      }
    });
}

const STALE_TMP_MS = 3600_000;

/**
 * Deja las `keep` copias mas recientes de cada tipo y borra los .tmp abandonados
 * (p. ej. por un corte de luz a mitad de copia). Nunca lanza: un archivo bloqueado
 * (abierto en otro programa, antivirus...) se deja para la siguiente poda.
 */
function prune(dir: string, keep: number, log: (msg: string) => void): void {
  const limit = Number.isFinite(keep) ? Math.max(1, Math.trunc(keep)) : 30;
  const remove = (name: string) => {
    try {
      rmSync(join(dir, name), { force: true });
    } catch (err) {
      log(`[personal-os] No se pudo borrar la copia antigua ${join(dir, name)}: ${(err as Error).message}`);
    }
  };
  const byReason = new Map<string, BackupFile[]>();
  for (const f of listBackups(dir)) {
    const reason = parseName(f.name)!.reason;
    byReason.set(reason, [...(byReason.get(reason) ?? []), f]);
  }
  for (const files of byReason.values()) {
    for (const f of files.slice(limit)) remove(f.name);
  }
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.startsWith(PREFIX) && n.endsWith('.db.tmp'));
  } catch {
    // Carpeta inaccesible: no hay nada que limpiar.
  }
  for (const name of names) {
    try {
      if (Date.now() - statSync(join(dir, name)).mtimeMs > STALE_TMP_MS) remove(name);
    } catch {
      // Desaparecio entre medias.
    }
  }
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
  return norm(a) === norm(b);
}

/** Primer nombre libre para este instante (las copias del mismo segundo no se pisan). */
function freeName(dir: string, reason: BackupResult['reason'], createdAt: Date): string {
  const base = `${PREFIX}${reason}-${stamp(createdAt)}`;
  for (let seq = 1; ; seq++) {
    const name = seq === 1 ? `${base}.db` : `${base}-${seq}.db`;
    if (!existsSync(join(dir, name)) && !existsSync(join(dir, `${name}.tmp`))) return name;
  }
}

export function verify(path: string): void {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare('PRAGMA quick_check').get() as Record<string, string>;
    const result = Object.values(row)[0];
    if (result !== 'ok') throw new Error(`La copia no supera la verificación: ${result}`);
  } finally {
    db.close();
  }
}

export function createBackup(ctx: AppContext, reason: BackupResult['reason'], log: (msg: string) => void = console.warn): BackupResult {
  const { dir, keep } = ctx.config.backup;
  const mirrors = ctx.config.backup.mirrors.filter((m, i, all) => !samePath(m, dir) && all.findIndex((o) => samePath(o, m)) === i);
  mkdirSync(dir, { recursive: true });
  const createdAt = ctx.now();
  const name = freeName(dir, reason, createdAt);
  const target = join(dir, name);
  const tmp = `${target}.tmp`;
  try {
    ctx.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    verify(tmp);
    renameSync(tmp, target);
  } catch (err) {
    rmSync(tmp, { force: true });
    const message = (err as Error).message;
    ctx.kv.set('backupError', { at: createdAt.toISOString(), message });
    throw new Error(`No se pudo crear la copia: ${message}`);
  }
  const result: BackupResult = {
    file: name,
    size: statSync(target).size,
    createdAt: createdAt.toISOString(),
    reason,
    mirrors: mirrors.map((m) => {
      const mirrorTmp = join(m, `${name}.tmp`);
      try {
        mkdirSync(m, { recursive: true });
        copyFileSync(target, mirrorTmp);
        renameSync(mirrorTmp, join(m, name));
        prune(m, keep, log);
        return { dir: m, ok: true, error: null };
      } catch (err) {
        rmSync(mirrorTmp, { force: true });
        return { dir: m, ok: false, error: (err as Error).message };
      }
    }),
  };
  prune(dir, keep, log);
  ctx.kv.set('lastBackup', result);
  ctx.kv.delete('backupError');
  return result;
}

export function backupStatus(ctx: AppContext): BackupStatus {
  const { dir, mirrors, keep } = ctx.config.backup;
  return {
    last: ctx.kv.get<BackupResult>('lastBackup') ?? null,
    lastError: ctx.kv.get<{ at: string; message: string }>('backupError') ?? null,
    dir,
    mirrors,
    keep,
    files: listBackups(dir),
  };
}

/** Hace una copia si la ultima tiene mas de `maxAgeMs`. Devuelve la copia o null. */
export function backupIfDue(ctx: AppContext, maxAgeMs = 20 * 3600_000): BackupResult | null {
  const last = ctx.kv.get<BackupResult>('lastBackup');
  if (last && ctx.now().getTime() - Date.parse(last.createdAt) < maxAgeMs) return null;
  return createBackup(ctx, 'auto');
}

export function scheduleBackups(ctx: AppContext, log: (msg: string) => void = console.log): () => void {
  const run = () => {
    try {
      const r = backupIfDue(ctx);
      if (r) {
        const failed = r.mirrors.filter((m) => !m.ok);
        log(`[personal-os] Copia de seguridad creada: ${r.file}${failed.length ? ` (fallo al copiar a: ${failed.map((f) => f.dir).join(', ')})` : ''}`);
      }
    } catch (err) {
      log(`[personal-os] ${(err as Error).message}`);
    }
  };
  run();
  const timer = setInterval(run, 3600_000);
  timer.unref();
  return () => clearInterval(timer);
}

