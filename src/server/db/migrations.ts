// Migraciones SQL versionadas. Nunca edites una migracion ya publicada:
// anade una nueva al final del array.

const base = `id TEXT PRIMARY KEY,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL`;

export const MIGRATIONS: string[] = [
  /* 1: esquema inicial */ `
CREATE TABLE kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE foods (
  ${base},
  name TEXT NOT NULL,
  basis TEXT NOT NULL CHECK (basis IN ('g','ml')),
  kcal_per100 REAL NOT NULL,
  protein_per100 REAL NOT NULL,
  carbs_per100 REAL NOT NULL,
  fat_per100 REAL NOT NULL,
  unit_size REAL,
  unit_name TEXT,
  favorite INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL
);

CREATE TABLE meal_entries (
  ${base},
  date TEXT NOT NULL,
  slot TEXT NOT NULL,
  food_id TEXT NOT NULL REFERENCES foods(id) ON DELETE CASCADE,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  origin TEXT NOT NULL,
  note TEXT
);
CREATE INDEX idx_meals_date ON meal_entries(date);

CREATE TABLE nutrition_goals (
  ${base},
  valid_from TEXT NOT NULL,
  kcal REAL, protein REAL, carbs REAL, fat REAL
);

CREATE TABLE exercises (
  ${base},
  name TEXT NOT NULL,
  muscle_group TEXT
);

CREATE TABLE routines (
  ${base},
  name TEXT NOT NULL,
  weekdays TEXT NOT NULL,
  exercises TEXT NOT NULL
);

CREATE TABLE workout_sessions (
  ${base},
  routine_id TEXT REFERENCES routines(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  notes TEXT
);
CREATE INDEX idx_sessions_date ON workout_sessions(date);

CREATE TABLE set_logs (
  ${base},
  session_id TEXT NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  set_number INTEGER NOT NULL,
  reps INTEGER NOT NULL,
  weight REAL NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sets_session ON set_logs(session_id);

CREATE TABLE sleep_logs (
  ${base},
  date TEXT NOT NULL,
  bed_time TEXT NOT NULL,
  wake_time TEXT NOT NULL,
  quality INTEGER,
  origin TEXT NOT NULL,
  note TEXT
);
CREATE INDEX idx_sleep_date ON sleep_logs(date);

CREATE TABLE projects (
  ${base},
  name TEXT NOT NULL,
  description TEXT,
  color TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (
  ${base},
  title TEXT NOT NULL,
  notes TEXT,
  due_date TEXT,
  due_time TEXT,
  priority TEXT NOT NULL,
  status TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  weight REAL NOT NULL DEFAULT 1,
  completed_at TEXT
);
CREATE INDEX idx_tasks_due ON tasks(due_date);

CREATE TABLE events (
  ${base},
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  external_id TEXT
);
CREATE INDEX idx_events_start ON events(start);
CREATE UNIQUE INDEX uq_events_external ON events(source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE time_entries (
  ${base},
  start TEXT NOT NULL,
  "end" TEXT,
  category TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  device TEXT,
  app TEXT,
  origin TEXT NOT NULL,
  note TEXT
);
CREATE INDEX idx_time_start ON time_entries(start);

CREATE TABLE accounts (
  ${base},
  name TEXT NOT NULL,
  institution TEXT,
  type TEXT NOT NULL,
  currency TEXT NOT NULL,
  balance REAL NOT NULL,
  balance_date TEXT NOT NULL,
  balance_origin TEXT NOT NULL,
  include_in_total INTEGER NOT NULL DEFAULT 1,
  mirror_of_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL
);

CREATE TABLE transactions (
  ${base},
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  transfer_group_id TEXT,
  origin TEXT NOT NULL,
  external_id TEXT
);
CREATE INDEX idx_tx_date ON transactions(date);
CREATE UNIQUE INDEX uq_tx_external ON transactions(account_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE scheduled_operations (
  ${base},
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  source TEXT NOT NULL
);

CREATE TABLE news_items (
  ${base},
  source_name TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  published_at TEXT,
  summary TEXT,
  relevance INTEGER NOT NULL DEFAULT 0,
  relevance_reasons TEXT NOT NULL DEFAULT '[]',
  feed TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_news_url ON news_items(url) WHERE url IS NOT NULL;

CREATE TABLE social_posts (
  ${base},
  platform TEXT NOT NULL,
  author TEXT NOT NULL,
  handle TEXT NOT NULL,
  text TEXT NOT NULL,
  url TEXT,
  published_at TEXT NOT NULL
);

CREATE TABLE videos (
  ${base},
  title TEXT NOT NULL,
  channel TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  thumbnail_url TEXT,
  published_at TEXT,
  verified_summary INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE news_briefings (
  ${base},
  date TEXT NOT NULL,
  facts TEXT NOT NULL,
  interpretations TEXT NOT NULL,
  consequences TEXT NOT NULL,
  generated_by TEXT NOT NULL
);

CREATE TABLE emails (
  ${base},
  from_name TEXT NOT NULL,
  from_address TEXT NOT NULL,
  subject TEXT NOT NULL,
  snippet TEXT NOT NULL,
  summary TEXT,
  received_at TEXT NOT NULL,
  priority TEXT NOT NULL,
  needs_reply INTEGER NOT NULL DEFAULT 0,
  starred INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  read INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  external_id TEXT
);
CREATE UNIQUE INDEX uq_email_external ON emails(source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE email_drafts (
  ${base},
  email_id TEXT NOT NULL REFERENCES emails(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  generated_by TEXT NOT NULL
);

CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  items_added INTEGER NOT NULL DEFAULT 0,
  message TEXT
);

CREATE TABLE ai_usage (
  date TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0
);
`,
  /* 2: sesiones de inicio de sesion (solo se guarda el hash del token) */ `
CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX idx_auth_sessions_expires ON auth_sessions(expires_at);
`,
  /* 3: enlaces al original (Gmail / Google Calendar) */ `
ALTER TABLE emails ADD COLUMN url TEXT;
ALTER TABLE events ADD COLUMN url TEXT;
`,
  /* 4: duracion y estado de directo de los videos de YouTube */ `
ALTER TABLE videos ADD COLUMN duration_sec INTEGER;
ALTER TABLE videos ADD COLUMN live_status TEXT;
`,
  /* 5: texto completo de las noticias (para el resumen de la IA) */ `
ALTER TABLE news_items ADD COLUMN content TEXT;
ALTER TABLE news_items ADD COLUMN content_status TEXT;
`,
  /* 6: sesiones de la app de terminales (fase 7). Sin salida de la terminal ni secretos. */ `
CREATE TABLE terminal_sessions (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL CHECK (length(nombre) BETWEEN 1 AND 60),
  proveedor TEXT NOT NULL CHECK (proveedor IN ('claude','codex','opencode','powershell')),
  boton_id TEXT NOT NULL,
  modelo TEXT,
  carpeta TEXT NOT NULL,
  worktree TEXT,
  cli_session_id TEXT,
  perfil TEXT,
  modo TEXT NOT NULL DEFAULT 'independiente' CHECK (modo IN ('independiente','equipo')),
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  estado TEXT NOT NULL CHECK (estado IN ('iniciando','activa','esperando','permiso','completada','detenida','fallida','perdida')),
  cols INTEGER NOT NULL DEFAULT 120,
  rows INTEGER NOT NULL DEFAULT 30,
  exit_code INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX idx_terminal_sessions_estado ON terminal_sessions(estado);
`,
  /* 7: redes de terminales y sus plantillas (fase 7, paso 6). `datos` es JSON: nodos y líneas, o capas y líneas. */ `
CREATE TABLE terminal_redes (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL CHECK (length(nombre) BETWEEN 1 AND 40),
  datos TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE terminal_plantillas_red (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL CHECK (length(nombre) BETWEEN 1 AND 40),
  datos TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`,
  /* 8: equipos de terminales (fase 7, paso 8): la tarea encargada a una red, sus entregas y los mensajes
     entre terminales (solo texto que se mandan las CLIs; nada de salida de terminal). */ `
CREATE TABLE terminal_equipos (
  id TEXT PRIMARY KEY,
  red_id TEXT NOT NULL REFERENCES terminal_redes(id) ON DELETE CASCADE,
  tarea TEXT NOT NULL CHECK (length(tarea) BETWEEN 1 AND 4000),
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  estado TEXT NOT NULL CHECK (estado IN ('en-curso','entregado','detenido')),
  entregas TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX idx_terminal_equipos_red ON terminal_equipos(red_id, created_at);
CREATE TABLE terminal_mensajes (
  id TEXT PRIMARY KEY,
  equipo_id TEXT NOT NULL REFERENCES terminal_equipos(id) ON DELETE CASCADE,
  de TEXT NOT NULL,
  a TEXT NOT NULL,
  texto TEXT NOT NULL CHECK (length(texto) BETWEEN 1 AND 8000),
  leido INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_terminal_mensajes_equipo ON terminal_mensajes(equipo_id, created_at);
`,
  /* 9: tareas de la oficina con sus agentes y eventos (reestructuración, paso 1), estadísticas y cambios
     de los modelos de OpenRouter, y rutinas (planta 3, desactivadas por defecto). Los campos JSON
     (checkpoint, depende_de, dias) se guardan como texto. */ `
CREATE TABLE oficina_tareas (
  id TEXT PRIMARY KEY,
  planta TEXT NOT NULL,
  origen TEXT NOT NULL CHECK (origen IN ('atlas','chat','rutina','automatizada')),
  instruccion TEXT NOT NULL CHECK (length(instruccion) BETWEEN 1 AND 8000),
  texto_original TEXT,
  idem_key TEXT NOT NULL UNIQUE,
  estado TEXT NOT NULL CHECK (estado IN ('pendiente','ejecutando','esperando','terminada','fallida','interrumpida','cancelada')),
  modelo_coordinador TEXT,
  tokens INTEGER NOT NULL DEFAULT 0,
  tope_tokens INTEGER,
  resumen TEXT,
  nota TEXT,
  web TEXT,
  error TEXT,
  checkpoint TEXT,
  atlas_avisado INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);
CREATE INDEX idx_oficina_tareas_estado ON oficina_tareas(estado, created_at);
CREATE INDEX idx_oficina_tareas_planta ON oficina_tareas(planta, created_at);
CREATE TABLE oficina_agentes (
  id TEXT PRIMARY KEY,
  tarea_id TEXT NOT NULL REFERENCES oficina_tareas(id) ON DELETE CASCADE,
  rol TEXT NOT NULL,
  puesto TEXT,
  modelo TEXT NOT NULL,
  skill TEXT,
  estado TEXT NOT NULL CHECK (estado IN ('pendiente','esperando','ejecutando','terminado','fallido','cancelado')),
  depende_de TEXT NOT NULL DEFAULT '[]',
  instruccion TEXT NOT NULL,
  resultado TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  coste REAL NOT NULL DEFAULT 0,
  revisiones INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);
CREATE INDEX idx_oficina_agentes_tarea ON oficina_agentes(tarea_id, created_at);
CREATE TABLE oficina_eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tarea_id TEXT NOT NULL REFERENCES oficina_tareas(id) ON DELETE CASCADE,
  agente_id TEXT REFERENCES oficina_agentes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
CREATE INDEX idx_oficina_eventos_tarea ON oficina_eventos(tarea_id, id);
CREATE INDEX idx_oficina_eventos_agente ON oficina_eventos(agente_id, id);
CREATE TABLE or_modelos_stats (
  modelo TEXT PRIMARY KEY,
  exitos INTEGER NOT NULL DEFAULT 0,
  fallos INTEGER NOT NULL DEFAULT 0,
  fallos_cuota INTEGER NOT NULL DEFAULT 0,
  latencia_total_ms INTEGER NOT NULL DEFAULT 0,
  avisos INTEGER NOT NULL DEFAULT 0,
  enfriado_hasta TEXT,
  ultimo_error TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE or_cambios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  de TEXT,
  a TEXT,
  motivo TEXT NOT NULL,
  detalle TEXT,
  at TEXT NOT NULL
);
CREATE INDEX idx_or_cambios_at ON or_cambios(at);
CREATE TABLE rutinas (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL CHECK (length(nombre) BETWEEN 1 AND 80),
  hora TEXT NOT NULL CHECK (hora GLOB '[01][0-9]:[0-5][0-9]' OR hora GLOB '2[0-3]:[0-5][0-9]'),
  frecuencia TEXT NOT NULL CHECK (frecuencia IN ('diaria','semanal','dias')),
  dias TEXT NOT NULL DEFAULT '[]',
  instruccion TEXT NOT NULL CHECK (length(instruccion) BETWEEN 1 AND 8000),
  planta TEXT NOT NULL,
  perfil TEXT NOT NULL DEFAULT 'gratuito' CHECK (perfil IN ('claude','gratuito')),
  prioridad INTEGER NOT NULL DEFAULT 0,
  recuperar_perdidas INTEGER NOT NULL DEFAULT 0 CHECK (recuperar_perdidas IN (0,1)),
  activa INTEGER NOT NULL DEFAULT 0 CHECK (activa IN (0,1)),
  ultima TEXT,
  siguiente TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_rutinas_siguiente ON rutinas(activa, siguiente);
`,
  /* peso corporal */ `
CREATE TABLE body_weights (
  ${base},
  date TEXT NOT NULL UNIQUE,
  kg REAL NOT NULL CHECK (kg BETWEEN 20 AND 400),
  note TEXT
);
CREATE INDEX idx_body_weights_date ON body_weights(date);
`,
  /* bloc de notas */ `
CREATE TABLE notes (
  ${base},
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL
);
CREATE INDEX idx_notes_project ON notes(project_id);
`,
  /* rol de las terminales de Claude */
  'ALTER TABLE terminal_sessions ADD COLUMN rol TEXT;',
  /* bloqueos con los que nació cada rol: al reanudar no se aflojan */
  'ALTER TABLE terminal_sessions ADD COLUMN rol_limites TEXT;',
  /* envíos del iPhone: cada id se trata una sola vez (reintentos sin duplicados) */ `
CREATE TABLE ios_envios (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,
  creado_en TEXT NOT NULL,
  recibido_en TEXT NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('ok', 'rechazado')),
  resultado_json TEXT NOT NULL
);
CREATE INDEX idx_ios_envios_recibido ON ios_envios(recibido_en);
`,
  /* businessOS: negocio de cada encargo. Vuelta atrás: ALTER TABLE oficina_tareas DROP COLUMN negocio; */
  'ALTER TABLE oficina_tareas ADD COLUMN negocio TEXT;',
  /* esfuerzo elegido al abrir la terminal (NULL = el de la CLI) */
  'ALTER TABLE terminal_sessions ADD COLUMN esfuerzo TEXT;',
];
