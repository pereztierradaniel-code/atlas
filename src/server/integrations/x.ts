// Publicaciones de X (Twitter) mediante twitter-cli, el backend de X de agent-reach.
// - Usa tu sesion de X (cookies TWITTER_AUTH_TOKEN y TWITTER_CT0 del .env). No es la API
//   oficial: X puede limitar la cuenta, por eso hay un intervalo minimo entre lecturas.
// - Solo lee (`user-posts`). Nunca se ejecuta sin las dos cookies: sin ellas twitter-cli
//   intentaria leerlas del navegador, y eso no se quiere.
// - Al proceso solo se le pasan las cookies de X y lo minimo del sistema, no otras claves.
// - Su carpeta de usuario es una vacia y aislada: si las cookies del .env caducan,
//   twitter-cli intenta leer las de los navegadores (Chrome, Edge, Firefox...) y asi
//   no las encuentra; la sincronizacion falla con un aviso en vez de usar otra cuenta.

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SocialPost, SyncRun } from '@shared/types';
import type { AppContext } from '../context';

export type XRunner = (handle: string, max: number) => Promise<unknown>;

export interface ParsedPost {
  id: string;
  author: string;
  handle: string;
  text: string;
  url: string;
  publishedAt: string;
}

const PER_ACCOUNT = 10;
const AUTO_MIN_MS = 2 * 60_000;
const MANUAL_MIN_MS = 30_000;
const KEEP_DAYS = 7;
/** Lo minimo del sistema; nada que apunte a la carpeta del usuario real. */
const SYSTEM_ENV = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT'];

/** Carpeta de usuario vacia para twitter-cli (ver arriba). */
function isolatedHome(): string {
  const home = join(tmpdir(), 'personalos-xcli');
  for (const d of ['Roaming', 'Local', 'Temp']) mkdirSync(join(home, d), { recursive: true });
  return home;
}

/** Entorno del proceso de twitter-cli: sus cookies, lo minimo del sistema y una carpeta de usuario aislada. */
export function cliEnv(cookies: { authToken: string; ct0: string }, home: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of SYSTEM_ENV) if (base[k] !== undefined) env[k] = base[k];
  const sep = home.includes('\\') ? '\\' : '/';
  return {
    ...env,
    USERPROFILE: home,
    HOME: home,
    APPDATA: `${home}${sep}Roaming`,
    LOCALAPPDATA: `${home}${sep}Local`,
    TEMP: `${home}${sep}Temp`,
    TMP: `${home}${sep}Temp`,
    TWITTER_AUTH_TOKEN: cookies.authToken,
    TWITTER_CT0: cookies.ct0,
    PYTHONIOENCODING: 'utf-8',
    NO_COLOR: '1',
  };
}

function defaultRunner(ctx: AppContext): XRunner {
  return (handle, max) =>
    new Promise((resolve, reject) => {
      const { cli, authToken, ct0 } = ctx.config.twitter;
      const home = isolatedHome();
      execFile(
        cli,
        ['user-posts', handle, '-n', String(max), '--json'],
        { env: cliEnv({ authToken: authToken!, ct0: ct0! }, home), cwd: home, timeout: 45_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
        (err, stdout) => {
          // twitter-cli tambien escribe JSON de error por stdout: se interpreta si lo hay.
          const text = String(stdout ?? '').trim();
          if (text.startsWith('{')) {
            try {
              return resolve(JSON.parse(text));
            } catch {
              // cae al error de abajo
            }
          }
          const code = (err as (Error & { code?: unknown; killed?: boolean }) | null)?.code;
          reject(new Error(!err ? 'salida no válida de twitter-cli' : code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'salida demasiado grande' : err.killed ? 'tiempo agotado' : 'twitter-cli falló'));
        },
      );
    });
}

interface CliTweet {
  id?: unknown;
  text?: unknown;
  author?: { name?: unknown; screenName?: unknown };
  createdAtISO?: unknown;
  isRetweet?: unknown;
}

/** Publicaciones propias (sin retuits) de la salida JSON de `twitter user-posts`. */
export function parseTweets(envelope: unknown): ParsedPost[] {
  const env = envelope as { ok?: boolean; data?: unknown; error?: { message?: unknown } } | null;
  if (!env || typeof env !== 'object') throw new Error('salida no válida de twitter-cli');
  if (env.ok !== true) throw new Error(String(env.error?.message ?? 'error desconocido de twitter-cli').slice(0, 300));
  if (!Array.isArray(env.data)) throw new Error('salida sin publicaciones');
  const out: ParsedPost[] = [];
  for (const t of env.data as CliTweet[]) {
    const id = String(t.id ?? '');
    const screen = String(t.author?.screenName ?? '');
    if (t.isRetweet === true || !/^\d+$/.test(id) || !/^\w{1,30}$/.test(screen)) continue;
    const date = new Date(String(t.createdAtISO ?? ''));
    if (Number.isNaN(date.getTime())) continue;
    out.push({
      id,
      author: String(t.author?.name ?? screen).slice(0, 100),
      handle: `@${screen}`,
      text: String(t.text ?? '').slice(0, 4000),
      url: `https://x.com/${screen}/status/${id}`,
      publishedAt: date.toISOString().replace('.000Z', 'Z'),
    });
  }
  return out;
}

const AUTH_ERROR = /\b(?:401|403)\b|cookie|unauthori[sz]ed|forbidden|login/i;

/** Lectura en curso: dos peticiones a la vez (abrir la app y el boton) comparten la misma. */
let inFlight: Promise<SyncRun> | null = null;

/**
 * Lee las ultimas publicaciones de las cuentas de X_ACCOUNTS. `auto` (al abrir la app)
 * no vuelve a leer si se leyo hace menos de 2 minutos; el boton, si hace menos de 30 s.
 */
export function syncX(ctx: AppContext, opts: { run?: XRunner; auto?: boolean } = {}): Promise<SyncRun> {
  if (inFlight) return inFlight;
  inFlight = doSync(ctx, opts).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function doSync(ctx: AppContext, opts: { run?: XRunner; auto?: boolean }): Promise<SyncRun> {
  const startedAt = ctx.now().toISOString();
  const finish = (status: SyncRun['status'], added: number, message: string | null, record = true): SyncRun => {
    const run: SyncRun = { id: randomUUID(), integrationId: 'x', startedAt, finishedAt: ctx.now().toISOString(), status, itemsAdded: added, message };
    if (record) {
      ctx.db
        .prepare('INSERT INTO sync_runs (id, integration_id, started_at, finished_at, status, items_added, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(run.id, run.integrationId, run.startedAt, run.finishedAt, run.status, run.itemsAdded, run.message);
    }
    return run;
  };
  // Retencion: siempre, aunque X no este configurado o no toque leer.
  const cutoff = new Date(ctx.now().getTime() - KEEP_DAYS * 86400_000).toISOString();
  ctx.db.prepare("DELETE FROM social_posts WHERE is_demo = 0 AND platform = 'x' AND published_at < ?").run(cutoff);

  const { authToken, ct0 } = ctx.config.twitter;
  const accounts = ctx.config.xAccounts;
  // Al abrir la app sin X configurado no se guarda nada en el historial (solo con el boton).
  if (!accounts.length) return finish('error', 0, 'No hay cuentas en X_ACCOUNTS (.env).', !opts.auto);
  if (!authToken || !ct0) return finish('error', 0, 'Faltan las cookies de X: TWITTER_AUTH_TOKEN y TWITTER_CT0 en .env.', !opts.auto);

  const last = ctx.kv.get<string>('xLastSyncAt');
  const minGap = opts.auto ? AUTO_MIN_MS : MANUAL_MIN_MS;
  if (last && ctx.now().getTime() - Date.parse(last) < minGap) {
    return finish('ok', 0, `Actualizado hace menos de ${opts.auto ? '2 min' : '30 s'}: no se vuelve a leer X todavía.`, false);
  }
  ctx.kv.set('xLastSyncAt', startedAt);

  const run = opts.run ?? defaultRunner(ctx);
  let added = 0;
  const errors: string[] = [];
  let authFailed = false;
  // De dos en dos: suficiente rapido y sin rafagas que llamen la atencion de X.
  for (let i = 0; i < accounts.length; i += 2) {
    await Promise.all(
      accounts.slice(i, i + 2).map(async (handle) => {
        try {
          for (const p of parseTweets(await run(handle, PER_ACCOUNT))) {
            if (ctx.db.prepare('SELECT 1 FROM social_posts WHERE url = ?').get(p.url)) continue;
            ctx.repos.posts.insert({ isDemo: false, platform: 'x', author: p.author, handle: p.handle, text: p.text, url: p.url, publishedAt: p.publishedAt } as Partial<SocialPost>);
            added++;
          }
        } catch (err) {
          const msg = (err as Error).message;
          if (AUTH_ERROR.test(msg)) authFailed = true;
          errors.push(`@${handle}: ${msg}`);
        }
      }),
    );
  }
  ctx.db.prepare("DELETE FROM social_posts WHERE is_demo = 0 AND platform = 'x' AND published_at < ?").run(cutoff);

  if (authFailed && errors.length === accounts.length) {
    return finish('error', 0, 'Las cookies de X no son válidas o han caducado: vuelve a exportar TWITTER_AUTH_TOKEN y TWITTER_CT0 desde x.com.');
  }
  return finish(errors.length === accounts.length ? 'error' : 'ok', added, errors.length ? errors.join('; ').slice(0, 1000) : null);
}
