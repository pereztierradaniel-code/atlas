// Tablas del rediseño 2026-12. No van en MIGRATIONS a propósito: las migraciones se aplican
// por posición y la rama terminales-rol añade las suyas al final; con IF NOT EXISTS estas
// tablas se crean siempre, sea cual sea el número de versión de la base (ver Decisiones).

import type { DB } from './db';

export const REDISENO_SQL = `
CREATE TABLE IF NOT EXISTS daily_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  auto_rule TEXT CHECK (auto_rule IS NULL OR auto_rule IN ('gimnasio','proyectos','proteina','sueno','plan')),
  position INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_checks (
  task_id TEXT NOT NULL REFERENCES daily_tasks(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  done INTEGER NOT NULL CHECK (done IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (task_id, date)
);
CREATE INDEX IF NOT EXISTS idx_daily_checks_date ON daily_checks(date);
CREATE TABLE IF NOT EXISTS mood_logs (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  slot TEXT NOT NULL CHECK (slot IN ('10','15','21')),
  mood INTEGER NOT NULL CHECK (mood BETWEEN 1 AND 5),
  energy INTEGER NOT NULL CHECK (energy BETWEEN 1 AND 5),
  origin TEXT NOT NULL CHECK (origin IN ('web','telegram')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (date, slot)
);
CREATE INDEX IF NOT EXISTS idx_mood_logs_date ON mood_logs(date);
CREATE TABLE IF NOT EXISTS day_plans (
  date TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('propuesto','aceptado')),
  energy INTEGER NOT NULL CHECK (energy BETWEEN 1 AND 5),
  mood INTEGER NOT NULL CHECK (mood BETWEEN 1 AND 5),
  imprevisto INTEGER NOT NULL DEFAULT 0,
  plan TEXT NOT NULL,
  generated_by TEXT NOT NULL CHECK (generated_by IN ('ia','reglas')),
  aviso TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_outbox (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pendiente','enviado','error','anulado')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  external_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_calendar_outbox_date ON calendar_outbox(date);
-- Eventos ya creados en Google Calendar que hay que borrar (Deshacer con la escritura por Claude).
CREATE TABLE IF NOT EXISTS calendar_borrados (
  id TEXT PRIMARY KEY,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export function ensureRediseno(db: DB): void {
  db.exec(REDISENO_SQL);
}
