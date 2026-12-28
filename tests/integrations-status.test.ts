import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { listIntegrations, syncNews, syncYoutube } from '../src/server/integrations/registry';
import type { FeedEntry } from '../src/server/integrations/rss';

const NOW = new Date('2026-11-03T12:00:00Z');
const CH1 = 'UCwd8Byi93KbnsYmCcKLExvQ';
const CH2 = 'UCaaaaaaaaaaaaaaaaaaaaaa';
let ctx: AppContext;

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => NOW });
});

let n = 0;
function run(integrationId: string, hoursAgo: number, status: 'ok' | 'error' = 'ok', message: string | null = null): void {
  const at = new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString();
  ctx.db
    .prepare('INSERT INTO sync_runs (id, integration_id, started_at, finished_at, status, items_added, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(`r${n++}`, integrationId, at, at, status, 0, message);
}
const info = (id: string, now?: Date) => listIntegrations(ctx, now).find((i) => i.id === id)!;

describe('aviso de Gmail y Calendar sin sincronizar', () => {
  it('una sincronización de hace menos de 48 h está conectada', () => {
    run('gmail', 20);
    run('google-calendar', 47);
    expect(info('gmail')).toMatchObject({ status: 'conectada', lastError: null });
    expect(info('google-calendar')).toMatchObject({ status: 'conectada', lastError: null });
  });

  it('más de 48 h sin una sincronización correcta es un error con texto claro', () => {
    run('gmail', 73);
    run('google-calendar', 100);
    const g = info('gmail');
    expect(g.status).toBe('error');
    expect(g.lastError).toBe('Sin sincronizar desde hace 3 días: revisa la tarea programada personal-os-sync-google');
    expect(info('google-calendar').lastError).toContain('personal-os-sync-google');
  });

  it('cuenta desde la última correcta aunque después haya fallos', () => {
    run('gmail', 60);
    run('gmail', 1, 'error', 'fallo del conector');
    // El error mas reciente se muestra tal cual.
    expect(info('gmail')).toMatchObject({ status: 'error', lastError: 'fallo del conector' });
  });

  it('el «ahora» se puede inyectar', () => {
    run('gmail', 1);
    expect(info('gmail').status).toBe('conectada');
    expect(info('gmail', new Date(NOW.getTime() + 72 * 3600_000)).status).toBe('error');
  });

  it('no afecta a otras integraciones ni a las que nunca se sincronizaron', () => {
    run('rss-news', 500);
    expect(info('rss-news').status).toBe('conectada');
    expect(info('gmail').status).toBe('configurada');
  });

  it('el texto pendiente explica la tarea diaria de las 10:00', () => {
    for (const id of ['gmail', 'google-calendar']) {
      const p = info(id).pending;
      expect(p).toContain('10:00');
      expect(p).not.toContain('bajo demanda');
    }
  });
});

describe('errores parciales visibles en Ajustes', () => {
  const entry = (url: string): FeedEntry => ({ title: 'Tipos de interés', url, sourceName: 'Fuente', summary: null, publishedAt: NOW.toISOString() });

  it('noticias: si falla un feed pero otro funciona, ok con aviso «Parcial:» visible', async () => {
    ctx.config.newsFeeds = ['https://bien.example.org/feed', 'https://mal.example.org/feed'];
    const r = await syncNews(ctx, async (feed) => {
      if (feed.includes('mal')) throw new Error('HTTP 500');
      return [entry('https://bien.example.org/a')];
    });
    expect(r.status).toBe('ok');
    expect(r.message).toBe('Parcial: mal.example.org: HTTP 500');
    expect(info('rss-news')).toMatchObject({ status: 'conectada', lastError: 'Parcial: mal.example.org: HTTP 500' });
  });

  it('noticias: sin fallos no hay aviso; si fallan todos es error sin «Parcial:»', async () => {
    ctx.config.newsFeeds = ['https://bien.example.org/feed'];
    expect((await syncNews(ctx, async () => [entry('https://bien.example.org/a')])).message).toBeNull();
    expect(info('rss-news').lastError).toBeNull();
    const r = await syncNews(ctx, async () => {
      throw new Error('caído');
    });
    expect(r).toMatchObject({ status: 'error', message: 'bien.example.org: caído' });
  });

  it('YouTube: un canal falla y otro funciona, ok con aviso «Parcial:»', async () => {
    ctx.config.youtubeChannelIds = [CH1, CH2];
    ctx.config.youtubeApiKey = 'clave-de-prueba';
    const r = await syncYoutube(ctx, {
      fetchFeed: async (url) => {
        if (url.includes(CH2)) throw new Error('HTTP 404');
        return [{ title: 'Vídeo', url: 'https://www.youtube.com/watch?v=abcdefghijk', sourceName: 'Canal', summary: null, publishedAt: NOW.toISOString() }];
      },
      fetchDetails: async () => new Map(),
    });
    expect(r.status).toBe('ok');
    expect(r.message!.startsWith(`Parcial: ${CH2}: HTTP 404`)).toBe(true);
    expect(info('youtube-rss').status).toBe('conectada');
    expect(info('youtube-rss').lastError).toBe(r.message);
  });

  it('YouTube: las notas informativas sin fallos no se muestran como error', async () => {
    ctx.config.youtubeChannelIds = [CH1];
    ctx.config.youtubeApiKey = undefined;
    const r = await syncYoutube(ctx, {
      fetchFeed: async () => [{ title: 'Vídeo', url: 'https://www.youtube.com/watch?v=abcdefghijk', sourceName: 'Canal', summary: null, publishedAt: NOW.toISOString() }],
    });
    expect(r.status).toBe('ok');
    expect(r.message).toContain('YOUTUBE_API_KEY');
    expect(r.message!.startsWith('Parcial:')).toBe(false);
    expect(info('youtube-rss').lastError).toBeNull();
  });
});
