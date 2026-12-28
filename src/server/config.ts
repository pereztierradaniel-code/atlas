// Configuracion leida del entorno. Los secretos solo viven en el proceso del
// servidor: nunca se serializan hacia el cliente ni se escriben en logs.

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

try {
  process.loadEnvFile?.('.env');
} catch {
  /* .env opcional */
}

const env = (k: string) => {
  const v = process.env[k]?.trim();
  return v ? v : undefined;
};

const list = (k: string) =>
  (env(k) ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const DEFAULT_NEWS_FEEDS = [
  'https://www.ecb.europa.eu/rss/press.html',
  'https://www.federalreserve.gov/feeds/press_all.xml',
];

export interface Config {
  port: number;
  host: string;
  databasePath: string;
  production: boolean;
  ai: { provider: 'none' | 'anthropic' | 'claude-code'; apiKey: string | undefined; model: string; dailyLimit: number };
  newsFeeds: string[];
  youtubeChannelIds: string[];
  /** Clave de la API de datos de YouTube: duracion y directos. Sin ella solo hay RSS. */
  youtubeApiKey: string | undefined;
  /** Cuentas de X que se siguen (sin @). */
  xAccounts: string[];
  /** Sesion de X para twitter-cli (backend de X de agent-reach) y ruta del ejecutable. */
  twitter: { authToken: string | undefined; ct0: string | undefined; cli: string };
  /** Nombres de host extra aceptados (p. ej. el nombre de Tailscale del equipo). */
  allowedHosts: string[];
  /** Duracion de la sesion de inicio de sesion, en dias. */
  sessionDays: number;
  /** Boveda de Obsidian (segundo cerebro) que muestra el apartado Cerebro. Solo lectura. */
  vaultPath: string;
  /** Carpetas de primer nivel de la boveda que no se muestran (p. ej. copias de seguridad). */
  vaultExclude: string[];
  /** Registro .jsonl de la actividad de la arana (lo escribe scripts/spider-hook.mjs). */
  vaultActivityPath: string;
  /** JSON del Dashboard de negocios que lee businessOS. Solo lectura. */
  businessDataPath: string;
  /** Carpetas raíz donde se pueden abrir terminales (app de terminales, fase 7). */
  terminalesRaices: string[];
  backup: {
    /** Carpeta principal de copias. */
    dir: string;
    /** Carpetas adicionales donde se replica cada copia (p. ej. otro disco). */
    mirrors: string[];
    /** Copias que se conservan en cada carpeta (las mas antiguas se borran). */
    keep: number;
    /** false desactiva las copias automaticas (p. ej. en pruebas). */
    auto: boolean;
  };
}

/** Copias a conservar (3-365). Un valor no numerico usa 30: con NaN la poda lo borraria todo. */
function backupKeep(raw: string | undefined): number {
  const n = Math.trunc(Number(raw ?? 30));
  return Number.isFinite(n) ? Math.min(365, Math.max(3, n)) : 30;
}

/** Bajo Documents. Cada raíz ofrece sus carpetas de primer nivel; las de Codigo van por área. */
const RAICES_TERMINALES = [['Proyectos'], ['Codigo'], ['Codigo', 'Webs'], ['Codigo', 'Automatizaciones'], []];

export function loadConfig(overrides: Partial<Config> = {}): Config {
  // Por defecto la IA usa la sesion de Claude Code (suscripcion). AI_PROVIDER=none la apaga y
  // AI_PROVIDER=anthropic (con ANTHROPIC_API_KEY) usa la API de pago.
  const rawProvider = env('AI_PROVIDER');
  const provider: Config['ai']['provider'] = rawProvider === 'anthropic' ? 'anthropic' : rawProvider === undefined || rawProvider === '' || rawProvider === 'claude-code' ? 'claude-code' : 'none';
  const defaultModel = provider === 'anthropic' ? 'claude-opus-5-5' : 'claude-haiku-5-5';
  const feeds = list('NEWS_RSS_FEEDS');
  return {
    port: Number(env('PORT') ?? 4310),
    host: env('HOST') ?? '127.0.0.1',
    databasePath: resolve(env('DATABASE_PATH') ?? 'data/personal-os.db'),
    production: process.env.NODE_ENV === 'production',
    ai: {
      provider,
      apiKey: env('ANTHROPIC_API_KEY'),
      model: env('AI_MODEL') ?? defaultModel,
      dailyLimit: Number(env('AI_DAILY_CALL_LIMIT') ?? 50),
    },
    newsFeeds: feeds.length ? feeds : DEFAULT_NEWS_FEEDS,
    youtubeChannelIds: list('YOUTUBE_CHANNEL_IDS'),
    youtubeApiKey: env('YOUTUBE_API_KEY') || undefined,
    // Como mucho 20 cuentas: cada una es una llamada a X en cada actualizacion.
    xAccounts: list('X_ACCOUNTS').map((a) => a.replace(/^@/, '')).filter((a) => /^\w{1,30}$/.test(a)).slice(0, 20),
    twitter: {
      authToken: env('TWITTER_AUTH_TOKEN') || undefined,
      ct0: env('TWITTER_CT0') || undefined,
      cli: env('TWITTER_CLI') ?? (process.platform === 'win32' ? join(homedir(), '.local', 'bin', 'twitter.exe') : 'twitter'),
    },
    allowedHosts: list('ALLOWED_HOSTS'),
    sessionDays: Math.min(90, Math.max(1, Number(env('SESSION_DAYS') ?? 30))),
    vaultPath: resolve(env('VAULT_PATH') ?? join(homedir(), 'Documents', 'SegundoCerebro')),
    vaultExclude: env('VAULT_EXCLUDE') !== undefined ? list('VAULT_EXCLUDE') : ['Copias'],
    vaultActivityPath: resolve(env('VAULT_ACTIVITY_PATH') ?? 'data/vault-activity.jsonl'),
    businessDataPath: resolve(env('BUSINESS_DATA_PATH') ?? join(homedir(), 'Documents', 'Codigo', 'Dashboard-negocios', 'data', 'datos.json')),
    terminalesRaices: (env('TERMINALES_RAICES') !== undefined ? list('TERMINALES_RAICES') : RAICES_TERMINALES.map((r) => join(homedir(), 'Documents', ...r))).map((d) => resolve(d)),
    backup: {
      dir: resolve(env('BACKUP_DIR') ?? 'data/backups'),
      mirrors: list('BACKUP_MIRROR_DIRS').map((d) => resolve(d)),
      keep: backupKeep(env('BACKUP_KEEP')),
      auto: env('BACKUP_AUTO') !== 'false',
    },
    ...overrides,
  };
}
