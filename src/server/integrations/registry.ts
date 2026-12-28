// Registro de integraciones. Cada una declara con honestidad que funciona hoy
// y que queda pendiente. Ninguna integracion pendiente simula datos reales.

import { randomUUID } from 'node:crypto';
import type { IntegrationInfo, SyncRun } from '@shared/types';
import { economicRelevance } from '@shared/logic/news';
import type { AppContext } from '../context';
import { fetchFeed, type FeedEntry } from './rss';
import { ensureNewsContent, type ArticleFetcher } from './article';
import { parseIsoDuration, shortCandidates, videoIdOf, type FeaturedVideo } from '@shared/logic/youtube';
import type { NewsItem, Video } from '@shared/types';
import { runAi, type AiProvider } from '../ai/provider';

type Def = Omit<IntegrationInfo, 'status' | 'lastSync' | 'lastError'> & {
  status: (ctx: AppContext) => IntegrationInfo['status'];
};

const DEFS: Def[] = [
  {
    id: 'rss-news', name: 'Noticias económicas (RSS)', category: 'Noticias',
    works: 'Descarga bajo demanda los comunicados de los feeds configurados (por defecto BCE y Reserva Federal), los clasifica por relevancia económica y los guarda con fuente, fecha y enlace.',
    pending: 'Resumen redactado por IA (requiere proveedor de IA). Más fuentes: añade feeds en NEWS_RSS_FEEDS.',
    envVars: ['NEWS_RSS_FEEDS'], status: () => 'configurada',
  },
  {
    id: 'youtube-rss', name: 'YouTube (RSS público de canales)', category: 'Vídeo',
    works: 'Obtiene los últimos vídeos de los canales indicados por RSS y, con YOUTUBE_API_KEY, su duración y si están en directo. Destaca un vídeo corto reciente con impacto económico (elegido por la IA o por palabras clave) o, si no hay ninguno, el directo.',
    pending: 'Se actualiza al pulsar Actualizar (no hay sincronización automática).',
    envVars: ['YOUTUBE_CHANNEL_IDS', 'YOUTUBE_API_KEY'], status: (ctx) => (ctx.config.youtubeChannelIds.length ? 'configurada' : 'no_configurada'),
  },
  {
    id: 'ai', name: 'Proveedor de IA (Anthropic)', category: 'IA',
    works: 'Resumen de noticias, resumen y borradores de correos, análisis orientativo de fotos de comida y chat de nutrición, con límite diario de llamadas.',
    pending: 'Desactivada con AI_PROVIDER=none. Por defecto usa la sesión de Claude Code; con AI_PROVIDER=anthropic usa ANTHROPIC_API_KEY.',
    envVars: ['AI_PROVIDER', 'ANTHROPIC_API_KEY', 'AI_MODEL', 'AI_DAILY_CALL_LIMIT'],
    status: (ctx) => (ctx.config.ai.provider === 'claude-code' || (ctx.config.ai.provider === 'anthropic' && ctx.config.ai.apiKey) ? 'configurada' : 'no_configurada'),
  },
  {
    id: 'gmail', name: 'Gmail', category: 'Correo',
    works: 'Sincronización de solo lectura de la bandeja de entrada mediante el conector de Gmail de Claude: remitente, asunto, extracto, leído/no leído y enlace al hilo. No duplica hilos y respeta lo que marques en la app (archivar, necesita respuesta).',
    pending: 'Se sincroniza solo cada día a las 10:00 con la tarea programada de Claude personal-os-sync-google (y puedes pedir a Claude «sincroniza Gmail» cuando quieras). Los borradores se quedan en la app; nunca se envía nada desde aquí.',
    envVars: [], status: () => 'configurada',
  },
  {
    id: 'google-calendar', name: 'Google Calendar', category: 'Calendario',
    works: 'Sincronización de solo lectura de tus calendarios (incluidos los festivos) mediante el conector de Google Calendar de Claude. Sin duplicados: los eventos borrados en Google desaparecen al volver a sincronizar.',
    pending: 'Se sincroniza solo cada día a las 10:00 con la tarea programada de Claude personal-os-sync-google (y puedes pedir a Claude «sincroniza el calendario» cuando quieras). Los eventos de Google se editan en Google; los internos, en la app.',
    envVars: [], status: () => 'configurada',
  },
  {
    id: 'x', name: 'X (Twitter)', category: 'Redes',
    works: 'Lee las últimas publicaciones de las cuentas de X_ACCOUNTS con twitter-cli (backend de X de agent-reach) y tu sesión de X. Se actualiza al abrir la app (como mucho cada 2 min) y con el botón.',
    pending: 'No es la API oficial: X puede limitar la cuenta y twitter-cli puede dejar de funcionar si X cambia su web. Las cookies caducan al cerrar sesión en x.com.',
    envVars: ['X_ACCOUNTS', 'TWITTER_AUTH_TOKEN', 'TWITTER_CT0'],
    status: (ctx) => (ctx.config.xAccounts.length && ctx.config.twitter.authToken && ctx.config.twitter.ct0 ? 'configurada' : 'no_configurada'),
  },
  {
    id: 'bank', name: 'Conexión bancaria (PSD2 / AISP)', category: 'Finanzas',
    works: 'Cuentas manuales, importación CSV sin duplicados y registro manual. Transferencias internas excluidas de ingresos y gastos.',
    pending: 'Proveedor regulado (AISP). Candidato: Enable Banking (nivel gratuito restringido a tus propias cuentas). GoCardless Bank Account Data no admite altas nuevas. Ver docs/INTEGRACIONES.md.',
    envVars: ['ENABLE_BANKING_APP_ID', 'ENABLE_BANKING_PRIVATE_KEY_PATH'], status: () => 'no_implementada',
  },
  {
    id: 'nutrition-db', name: 'Base de datos nutricional (Open Food Facts)', category: 'Nutricion',
    works: 'Catálogo propio de alimentos con valores por 100 g/ml y unidades.',
    pending: 'Búsqueda en Open Food Facts (gratuita, sin clave) aún no conectada.',
    envVars: [], status: () => 'no_implementada',
  },
  {
    id: 'health', name: 'Salud y sueño (Health Connect / Apple Health)', category: 'Salud',
    works: 'Registro manual de sueño diferenciando origen manual o dispositivo.',
    pending: 'Requiere app móvil complementaria: Health Connect (Android) o HealthKit (iOS) no son accesibles desde una web.',
    envVars: [], status: () => 'no_implementada',
  },
  {
    id: 'screen-time', name: 'Tiempo de uso de dispositivos', category: 'Tiempo digital',
    works: 'Entradas manuales e importación CSV de uso por aplicación.',
    pending: 'Agente local opcional (Windows/macOS) o app Android con UsageStatsManager. iOS no permite exportar Screen Time.',
    envVars: [], status: () => 'no_implementada',
  },
];

/** Integraciones que importa la tarea programada diaria de Claude: avisan si llevan demasiado sin sincronizar. */
const SCHEDULED_IDS = new Set(['gmail', 'google-calendar']);
const STALE_AFTER_MS = 48 * 3600_000;
/** Marcador estable de los runs 'ok' en los que fallo alguna fuente (feed o canal). */
export const PARTIAL_PREFIX = 'Parcial:';

export function listIntegrations(ctx: AppContext, now: Date = ctx.now()): IntegrationInfo[] {
  return DEFS.map(({ status, ...d }) => {
    const last = ctx.db
      .prepare('SELECT * FROM sync_runs WHERE integration_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(d.id) as Record<string, string> | undefined;
    let st: IntegrationInfo['status'] = last?.status === 'error' ? 'error' : last ? 'conectada' : status(ctx);
    let lastError: string | null =
      last?.status === 'error' || last?.message?.startsWith(PARTIAL_PREFIX) ? (last.message ?? null) : null;
    if (st === 'conectada' && SCHEDULED_IDS.has(d.id)) {
      const ok = ctx.db
        .prepare("SELECT finished_at FROM sync_runs WHERE integration_id = ? AND status = 'ok' ORDER BY started_at DESC LIMIT 1")
        .get(d.id) as { finished_at: string } | undefined;
      const age = ok ? now.getTime() - Date.parse(ok.finished_at) : Infinity;
      if (age > STALE_AFTER_MS) {
        st = 'error';
        lastError = `Sin sincronizar desde hace ${Math.floor(age / 86_400_000)} días: revisa la tarea programada personal-os-sync-google`;
      }
    }
    return { ...d, status: st, lastSync: last?.finished_at ?? null, lastError };
  });
}

function recordRun(ctx: AppContext, run: SyncRun): void {
  ctx.db
    .prepare('INSERT INTO sync_runs (id, integration_id, started_at, finished_at, status, items_added, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(run.id, run.integrationId, run.startedAt, run.finishedAt, run.status, run.itemsAdded, run.message);
}

/** Sincroniza los feeds de noticias. No duplica elementos (indice unico por URL). */
/** Con `articleFetcher` tambien lee el texto de las noticias nuevas (y recalcula su relevancia). */
export async function syncNews(ctx: AppContext, fetcher = fetchFeed, articleFetcher?: ArticleFetcher): Promise<SyncRun> {
  const startedAt = new Date().toISOString();
  let added = 0;
  const errors: string[] = [];
  const fresh: NewsItem[] = [];
  for (const feed of ctx.config.newsFeeds) {
    try {
      const entries = await fetcher(feed);
      for (const e of entries.slice(0, 40)) {
        const exists = e.url
          ? ctx.db.prepare('SELECT 1 FROM news_items WHERE url = ?').get(e.url)
          : ctx.db.prepare('SELECT 1 FROM news_items WHERE url IS NULL AND feed = ? AND title = ?').get(feed, e.title);
        if (exists) continue;
        // La fuente cuenta: un comunicado de un banco central es relevante aunque el titular no lo diga.
        const rel = economicRelevance(`${e.title} ${e.summary ?? ''} ${e.sourceName}`);
        fresh.push(ctx.repos.news.insert({
          isDemo: false, sourceName: e.sourceName, title: e.title, url: e.url, publishedAt: e.publishedAt,
          summary: e.summary, relevance: rel.score, relevanceReasons: rel.reasons, feed, content: null, contentStatus: null,
        }));
        added++;
      }
    } catch (err) {
      errors.push(`${new URL(feed).hostname}: ${(err as Error).message}`);
    }
  }
  if (articleFetcher && fresh.length) {
    // Las 25 mas recientes y como mucho 30 s: el resto se lee al pedir el resumen.
    const recent = [...fresh].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')).slice(0, 25);
    await ensureNewsContent(ctx, recent, articleFetcher, { budgetMs: 30_000 });
  }
  const run: SyncRun = {
    id: randomUUID(), integrationId: 'rss-news', startedAt, finishedAt: new Date().toISOString(),
    status: errors.length === ctx.config.newsFeeds.length ? 'error' : 'ok', itemsAdded: added,
    message: null,
  };
  // Si fallan algunos feeds pero no todos, el run es 'ok' y el aviso lleva el marcador para que se vea en Ajustes.
  if (errors.length) run.message = `${run.status === 'ok' ? `${PARTIAL_PREFIX} ` : ''}${errors.join('; ')}`;
  recordRun(ctx, run);
  return run;
}

export interface YoutubeDeps {
  fetchFeed: (url: string) => Promise<FeedEntry[]>;
  fetchDetails: (ids: string[], apiKey: string) => Promise<Map<string, { durationSec: number | null; liveStatus: 'live' | 'upcoming' | 'none' }>>;
  ai: AiProvider | null;
}

/** Duracion y estado de directo con la API de datos de YouTube (1 unidad de cuota por cada 50 videos). */
export async function fetchYoutubeDetails(ids: string[], apiKey: string, timeoutMs = 10_000): ReturnType<YoutubeDeps['fetchDetails']> {
  const out: Awaited<ReturnType<YoutubeDeps['fetchDetails']>> = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.searchParams.set('part', 'contentDetails,snippet');
    url.searchParams.set('id', ids.slice(i, i + 50).join(','));
    url.searchParams.set('fields', 'items(id,contentDetails/duration,snippet/liveBroadcastContent)');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      // La clave va en cabecera para que no acabe en la URL (ni en logs o mensajes de error).
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'x-goog-api-key': apiKey } });
      if (!res.ok) throw new Error(`API de YouTube: HTTP ${res.status}`);
      const body = (await res.json()) as { items?: { id: string; contentDetails?: { duration?: string }; snippet?: { liveBroadcastContent?: string } }[] };
      for (const it of body.items ?? []) {
        const live = it.snippet?.liveBroadcastContent;
        out.set(it.id, {
          durationSec: it.contentDetails?.duration ? parseIsoDuration(it.contentDetails.duration) : null,
          liveStatus: live === 'live' || live === 'upcoming' ? live : 'none',
        });
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return out;
}

const AI_EVERY_MS = 3 * 3600_000;
/** Tras un fallo de la IA no se reintenta enseguida (cada intento gasta cuota). */
const AI_RETRY_AFTER_FAIL_MS = 15 * 60_000;
/** Un directo mas antiguo que esto no se destaca (puede ser un estado sin refrescar). */
const LIVE_MAX_AGE_MS = 48 * 3600_000;
const PICK_SCHEMA = {
  type: 'object',
  properties: { index: { type: ['integer', 'null'] }, reason: { type: 'string' } },
  required: ['index', 'reason'],
  additionalProperties: false,
};

function keywordPick(shorts: Video[]): { video: Video; reason: string } | null {
  let best: { video: Video; score: number; reasons: string[] } | null = null;
  for (const v of shorts) {
    const r = economicRelevance(v.title);
    if (r.score > 0 && (!best || r.score > best.score)) best = { video: v, ...r };
  }
  return best && { video: best.video, reason: `Trata de: ${best.reasons.join(', ')}` };
}

/** Elige el video destacado: corto y relevante (IA o palabras clave), si no el directo, si no el mas reciente. */
async function pickFeatured(ctx: AppContext, ai: AiProvider | null, notes: string[]): Promise<FeaturedVideo | null> {
  const now = ctx.now();
  const pickedAt = now.toISOString();
  const videos = ctx.repos.videos.list({ where: ['is_demo = 0'], orderBy: 'published_at DESC', limit: 200 });
  if (!videos.length) return null;
  const shorts = shortCandidates(videos, now).slice(0, 20);
  let choice: { video: Video; reason: string; by: 'ia' | 'palabras' } | null = null;
  if (shorts.length && ai) {
    const prev = ctx.kv.get<{ at: string; url: string | null; reason: string }>('youtubeAiPick');
    const failedAt = ctx.kv.get<string>('youtubeAiFailAt');
    if (failedAt && now.getTime() - Date.parse(failedAt) < AI_RETRY_AFTER_FAIL_MS) {
      const k = keywordPick(shorts);
      if (k) choice = { ...k, by: 'palabras' };
    } else if (prev && now.getTime() - Date.parse(prev.at) < AI_EVERY_MS) {
      // Como mucho una llamada a la IA cada 3 horas: se reutiliza su ultima eleccion. Si dijo
      // que ninguno era relevante se respeta (se pondra el directo); si su video ya no es
      // candidato, se elige por palabras clave.
      const v = prev.url ? shorts.find((x) => x.url === prev.url) : undefined;
      if (v) choice = { video: v, reason: prev.reason, by: 'ia' };
      else if (prev.url) {
        const k = keywordPick(shorts);
        if (k) choice = { ...k, by: 'palabras' };
      }
    } else {
      try {
        const list = shorts
          // Titulos de un tercero: sin saltos de linea para que no puedan imitar otras entradas.
          .map((v, i) => `${i}. [hace ${Math.max(1, Math.round((now.getTime() - Date.parse(v.publishedAt!)) / 3600_000))} h · ${Math.round(v.durationSec! / 60)} min] ${v.title.replace(/\s+/g, ' ')}`)
          .join('\n');
        const out = await runAi(ctx, ai, {
          system:
            'Eres el filtro de vídeos de un panel personal. El usuario quiere ver un vídeo corto y reciente sobre algo que pueda cambiar algo en la economía ' +
            '(mercados, tipos de interés, inflación, energía, comercio, empleo, vivienda o geopolítica con impacto económico claro). ' +
            'Elige como mucho uno: el de mayor impacto económico. Si ninguno lo tiene claramente, devuelve index null. ' +
            'reason: una frase en español explicando por qué importa.',
          messages: [{ role: 'user', content: `Vídeos recientes:\n${list}` }],
          jsonSchema: PICK_SCHEMA,
          maxTokens: 300,
        });
        const parsed = JSON.parse(out) as { index: unknown; reason: unknown };
        const idx = typeof parsed.index === 'number' && Number.isInteger(parsed.index) && shorts[parsed.index] ? parsed.index : null;
        const reason = typeof parsed.reason === 'string' ? parsed.reason.slice(0, 300) : '';
        ctx.kv.set('youtubeAiPick', { at: pickedAt, url: idx === null ? null : shorts[idx]!.url, reason });
        ctx.kv.delete('youtubeAiFailAt');
        if (idx !== null) choice = { video: shorts[idx]!, reason, by: 'ia' };
      } catch (err) {
        ctx.kv.set('youtubeAiFailAt', pickedAt);
        notes.push(`IA no disponible para elegir el vídeo (${(err as Error).message}): se usan palabras clave`);
        const k = keywordPick(shorts);
        if (k) choice = { ...k, by: 'palabras' };
      }
    }
  } else if (shorts.length) {
    const k = keywordPick(shorts);
    if (k) choice = { ...k, by: 'palabras' };
  }
  if (choice) return { url: choice.video.url, kind: 'short', reason: choice.reason, by: choice.by, pickedAt };

  const byDate = (a: Video, b: Video) => Date.parse(b.publishedAt ?? '') - Date.parse(a.publishedAt ?? '');
  const live = videos
    .filter((v) => v.liveStatus === 'live' && v.publishedAt && now.getTime() - Date.parse(v.publishedAt) < LIVE_MAX_AGE_MS)
    .sort(byDate)[0];
  if (live) {
    const reason = shorts.length ? 'Ningún vídeo corto reciente es lo bastante relevante: se muestra el directo.' : 'No hay vídeos cortos recientes: se muestra el directo.';
    return { url: live.url, kind: 'live', reason, by: null, pickedAt };
  }
  const latest = [...videos].sort(byDate)[0]!;
  return { url: latest.url, kind: 'latest', reason: 'No hay directo ni vídeo corto destacado: se muestra el más reciente.', by: null, pickedAt };
}

export async function syncYoutube(ctx: AppContext, deps: Partial<YoutubeDeps> = {}): Promise<SyncRun> {
  const d: YoutubeDeps = { fetchFeed, fetchDetails: fetchYoutubeDetails, ai: null, ...deps };
  const startedAt = new Date().toISOString();
  let added = 0;
  const errors: string[] = [];
  const notes: string[] = [];
  const seen: { id: string; url: string }[] = [];
  for (const channelId of ctx.config.youtubeChannelIds) {
    if (!/^UC[\w-]{22}$/.test(channelId)) {
      errors.push(`ID de canal no válido: ${channelId}`);
      continue;
    }
    try {
      const entries = await d.fetchFeed(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
      for (const e of entries) {
        const id = e.url ? videoIdOf(e.url) : null;
        if (!e.url || !id) continue;
        seen.push({ id, url: e.url });
        if (ctx.db.prepare('SELECT 1 FROM videos WHERE url = ?').get(e.url)) continue;
        ctx.repos.videos.insert({
          isDemo: false, title: e.title, channel: e.author ?? e.sourceName, url: e.url,
          thumbnailUrl: e.thumbnailUrl ?? null, publishedAt: e.publishedAt, verifiedSummary: false, durationSec: null, liveStatus: null,
        });
        added++;
      }
    } catch (err) {
      errors.push(`${channelId}: ${(err as Error).message}`);
    }
  }
  const key = ctx.config.youtubeApiKey;
  if (!key) notes.push('Sin YOUTUBE_API_KEY no se sabe la duración ni si hay directo: se muestra el vídeo más reciente');
  else {
    // Tambien los directos y programados guardados que ya no salen en el canal: si no,
    // se quedarian «en directo» para siempre.
    const stale = ctx.db.prepare("SELECT url FROM videos WHERE is_demo = 0 AND live_status IN ('live', 'upcoming')").all() as { url: string }[];
    for (const r of stale) {
      const id = videoIdOf(r.url);
      if (id && !seen.some((s) => s.id === id)) seen.push({ id, url: r.url });
    }
  }
  if (key && seen.length) {
    try {
      // Tambien los ya guardados: un directo deja de estarlo y cambia su duracion.
      const details = await d.fetchDetails(seen.map((s) => s.id), key);
      for (const s of seen) {
        const det = details.get(s.id);
        const row = ctx.db.prepare('SELECT id FROM videos WHERE url = ?').get(s.url) as { id: string } | undefined;
        if (det && row) ctx.repos.videos.update(row.id, det);
      }
    } catch (err) {
      errors.push(`Duración y directo: ${(err as Error).message}`);
    }
  }
  const featured = await pickFeatured(ctx, d.ai, notes);
  if (featured) ctx.kv.set('youtubeFeatured', featured);
  const run: SyncRun = {
    id: randomUUID(), integrationId: 'youtube-rss', startedAt, finishedAt: new Date().toISOString(),
    status: errors.length && !seen.length ? 'error' : 'ok', itemsAdded: added,
    message: [...errors, ...notes].join('; ') || null,
  };
  // Fallos parciales (algun canal o la API de detalles): run 'ok' con marcador. Las notas solas no son fallos.
  if (errors.length && run.status === 'ok') run.message = `${PARTIAL_PREFIX} ${run.message}`;
  recordRun(ctx, run);
  return run;
}
