import type { Settings } from '@shared/types';
import { resolveTimeZone } from '@shared/time';
import type { Config } from './config';
import { openDatabase, type DB } from './db/db';
import { createRepos, type Repos } from './db/tables';

export interface AppContext {
  db: DB;
  repos: Repos;
  config: Config;
  kv: KV;
  settings(): Settings;
  /** Zona horaria efectiva: la configurada o, si no hay, la del sistema. */
  timeZone(): string;
  now(): Date;
}

export class KV {
  constructor(private db: DB) {}
  get<V>(key: string): V | undefined {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as V) : undefined;
  }
  set(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }
  delete(key: string): void {
    this.db.prepare('DELETE FROM kv WHERE key = ?').run(key);
  }
}

export const DEFAULT_SETTINGS: Settings = {
  userName: 'Dani',
  currency: 'EUR',
  locale: 'es-ES',
  timeZone: null,
  location: null,
  activeProjectId: null,
};

export function createContext(config: Config, opts: { now?: () => Date } = {}): AppContext {
  const db = openDatabase(config.databasePath);
  const kv = new KV(db);
  const settings = () => ({ ...DEFAULT_SETTINGS, ...(kv.get<Partial<Settings>>('settings') ?? {}) });
  return {
    db,
    repos: createRepos(db),
    config,
    kv,
    settings,
    timeZone: () => resolveTimeZone(settings().timeZone),
    now: opts.now ?? (() => new Date()),
  };
}
