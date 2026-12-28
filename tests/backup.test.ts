import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { backupIfDue, createBackup, listBackups } from '../src/server/backup';
import { restoreBackup } from '../src/server/restore';

let root: string;
let ctx: AppContext;
let clock: Date;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pos-backup-'));
  clock = new Date('2026-10-22T08:00:00Z');
  ctx = createContext(
    loadConfig({
      databasePath: ':memory:',
      backup: { dir: join(root, 'copias'), mirrors: [join(root, 'disco-f')], keep: 3, auto: false },
    }),
    { now: () => clock },
  );
  ctx.repos.tasks.insert({ isDemo: false, title: 'Tarea real', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null });
});

afterEach(() => {
  ctx.db.close();
  rmSync(root, { recursive: true, force: true });
});

describe('copias de seguridad', () => {
  it('crea una copia coherente y la replica en el espejo', () => {
    const r = createBackup(ctx, 'manual');
    expect(r.file).toBe('personal-os-manual-2026-10-22T08-00-00Z.db');
    expect(r.mirrors).toEqual([{ dir: join(root, 'disco-f'), ok: true, error: null }]);
    for (const dir of ['copias', 'disco-f']) {
      const copy = new DatabaseSync(join(root, dir, r.file), { readOnly: true });
      const row = copy.prepare('SELECT title FROM tasks').get() as { title: string };
      expect(row.title).toBe('Tarea real');
      copy.close();
    }
  });

  it('conserva solo las N copias más recientes en cada carpeta', () => {
    for (let h = 0; h < 5; h++) {
      clock = new Date(Date.UTC(2026, 9, 22 + h, 8));
      createBackup(ctx, 'auto');
    }
    const names = listBackups(join(root, 'copias')).map((f) => f.name);
    expect(names).toEqual(['personal-os-auto-2026-10-26T08-00-00Z.db', 'personal-os-auto-2026-10-25T08-00-00Z.db', 'personal-os-auto-2026-10-24T08-00-00Z.db']);
    expect(readdirSync(join(root, 'disco-f'))).toHaveLength(3);
  });

  it('la copia automática solo se hace si la última tiene más de 20 horas', () => {
    expect(backupIfDue(ctx)).not.toBeNull();
    clock = new Date(clock.getTime() + 19 * 3600_000);
    expect(backupIfDue(ctx)).toBeNull();
    clock = new Date(clock.getTime() + 2 * 3600_000);
    expect(backupIfDue(ctx)).not.toBeNull();
  });

  it('un espejo inaccesible no impide la copia principal', () => {
    const blocker = join(root, 'no-es-carpeta');
    writeFileSync(blocker, 'x');
    ctx.config.backup.mirrors = [join(blocker, 'dentro')];
    const r = createBackup(ctx, 'manual');
    expect(r.mirrors[0]!.ok).toBe(false);
    expect(listBackups(join(root, 'copias'))).toHaveLength(1);
  });

  it('la API muestra el estado y permite hacer una copia manual', async () => {
    const app = createApp(ctx, { ai: null });
    const headers = { host: '127.0.0.1:4310', 'x-personal-os': '1' };
    const post = await app.request('/api/backups', { method: 'POST', headers });
    expect(post.status).toBe(201);
    const status = (await (await app.request('/api/backups', { headers })).json()) as { last: { reason: string }; files: unknown[] };
    expect(status.last.reason).toBe('manual');
    expect(status.files).toHaveLength(1);
  });

  it('dos copias en el mismo segundo no se pisan ni borran la anterior', () => {
    const a = createBackup(ctx, 'auto');
    const b = createBackup(ctx, 'auto');
    expect(a.file).not.toBe(b.file);
    const names = listBackups(join(root, 'copias')).map((f) => f.name);
    expect(names).toContain(a.file);
    expect(names).toContain(b.file);
  });

  it('las copias manuales no desplazan a las diarias', () => {
    createBackup(ctx, 'auto');
    for (let i = 0; i < 6; i++) {
      clock = new Date(clock.getTime() + 60_000);
      createBackup(ctx, 'manual');
    }
    const names = listBackups(join(root, 'copias')).map((f) => f.name);
    expect(names.filter((n) => n.includes('-auto-'))).toHaveLength(1);
    expect(names.filter((n) => n.includes('-manual-'))).toHaveLength(3);
  });

  it('no deja archivos a medias con nombre de copia', () => {
    createBackup(ctx, 'auto');
    expect(readdirSync(join(root, 'copias')).filter((n) => n.endsWith('.tmp'))).toHaveLength(0);
  });

  it('un espejo igual a la carpeta principal se ignora', () => {
    ctx.config.backup.mirrors = [join(root, 'copias')];
    const r = createBackup(ctx, 'manual');
    expect(r.mirrors).toEqual([]);
    expect(listBackups(join(root, 'copias'))).toHaveLength(1);
  });
});

describe('copias: casos de la revisión', () => {
  it('un BACKUP_KEEP no numérico usa 30 en vez de borrar todas las copias', () => {
    const prev = process.env.BACKUP_KEEP;
    process.env.BACKUP_KEEP = 'treinta';
    try {
      expect(loadConfig().backup.keep).toBe(30);
    } finally {
      if (prev === undefined) delete process.env.BACKUP_KEEP;
      else process.env.BACKUP_KEEP = prev;
    }
  });

  it('con keep inválido la poda no borra la copia recién creada', () => {
    ctx.config.backup.keep = Number.NaN;
    const r = createBackup(ctx, 'auto');
    expect(listBackups(join(root, 'copias')).map((f) => f.name)).toContain(r.file);
  });

  it('una copia antigua bloqueada no hace fallar la copia nueva', () => {
    const first = createBackup(ctx, 'auto');
    const locked = new DatabaseSync(join(root, 'copias', first.file), { readOnly: true });
    locked.prepare('SELECT 1').get();
    try {
      for (let h = 1; h <= 4; h++) {
        clock = new Date(Date.UTC(2026, 9, 22 + h, 8));
        expect(() => createBackup(ctx, 'auto')).not.toThrow();
      }
      expect(ctx.kv.get<{ createdAt: string }>('lastBackup')!.createdAt).toBe('2026-10-26T08:00:00.000Z');
    } finally {
      locked.close();
    }
  });

  it('borra los .tmp abandonados de más de una hora', () => {
    mkdirSync(join(root, 'copias'), { recursive: true });
    const stale = join(root, 'copias', 'personal-os-auto-2026-10-21T08-00-00Z.db.tmp');
    const fresh = join(root, 'copias', 'personal-os-auto-2026-10-22T07-59-00Z.db.tmp');
    writeFileSync(stale, 'x');
    writeFileSync(fresh, 'x');
    const old = new Date(Date.now() - 2 * 3600_000);
    utimesSync(stale, old, old);
    createBackup(ctx, 'auto');
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });
});

describe('restauración', () => {
  it('restaura incluyendo los cambios que solo estaban en el WAL', () => {
    const source = join(root, 'origen.db');
    const live = new DatabaseSync(source);
    live.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('en el wal');");
    // La conexion sigue abierta: el cambio esta en origen.db-wal, no en origen.db.
    const dbPath = join(root, 'data', 'personal-os.db');
    mkdirSync(join(root, 'data'), { recursive: true });
    writeFileSync(dbPath, '');
    restoreBackup({ source, dbPath, safetyDir: join(root, 'seguridad') });
    live.close();
    const restored = new DatabaseSync(dbPath, { readOnly: true });
    expect((restored.prepare('SELECT v FROM t').get() as { v: string }).v).toBe('en el wal');
    restored.close();
    expect(readdirSync(join(root, 'seguridad'))).toContain('personal-os.db');
  });

  it('si la copia no es válida, la base actual no se toca', () => {
    const dbPath = join(root, 'data', 'personal-os.db');
    mkdirSync(join(root, 'data'), { recursive: true });
    const current = new DatabaseSync(dbPath);
    current.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('actual');");
    current.close();
    const broken = join(root, 'rota.db');
    writeFileSync(broken, 'esto no es una base de datos');
    expect(() => restoreBackup({ source: broken, dbPath, safetyDir: join(root, 'seguridad') })).toThrow();
    const check = new DatabaseSync(dbPath, { readOnly: true });
    expect((check.prepare('SELECT v FROM t').get() as { v: string }).v).toBe('actual');
    check.close();
    expect(readdirSync(join(root, 'data')).filter((n) => n.includes('restoring'))).toHaveLength(0);
  });
});
