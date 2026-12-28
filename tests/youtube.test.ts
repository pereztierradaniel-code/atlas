import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { syncYoutube, type YoutubeDeps } from '../src/server/integrations/registry';
import { parseIsoDuration, shortCandidates } from '../src/shared/logic/youtube';
import type { AiProvider, AiRequest } from '../src/server/ai/provider';
import type { FeedEntry } from '../src/server/integrations/rss';
import type { Video } from '../src/shared/types';

const CH = 'UCwd8Byi93KbnsYmCcKLExvQ';
const NOW = new Date('2026-10-23T10:00:00Z');

// Datos inventados con la forma del RSS de un canal y de la API de YouTube.
const feed = (items: { id: string; title: string; hoursAgo: number }[]): FeedEntry[] =>
  items.map((i) => ({
    title: i.title, url: `https://www.youtube.com/watch?v=${i.id}`, sourceName: 'Canal', author: 'Canal de prueba', summary: null,
    publishedAt: new Date(NOW.getTime() - i.hoursAgo * 3600_000).toISOString(), thumbnailUrl: `https://i.ytimg.com/vi/${i.id}/hqdefault.jpg`,
  }));
const ITEMS = [
  { id: 'live0000001', title: 'DIRECTO | Mercados en vivo', hoursAgo: 1 },
  { id: 'short000001', title: 'ÚLTIMA HORA | El BCE sube los tipos de interés', hoursAgo: 2 },
  { id: 'short000002', title: 'ÚLTIMA HORA | Polémica en un partido de fútbol', hoursAgo: 3 },
  { id: 'long0000001', title: 'Análisis largo de la inflación', hoursAgo: 4 },
  { id: 'old00000001', title: 'Petróleo: lo que pasó ayer', hoursAgo: 30 },
];
const DETAILS: Record<string, { duration: string; live: 'live' | 'upcoming' | 'none' }> = {
  live0000001: { duration: 'P0D', live: 'live' },
  short000001: { duration: 'PT8M12S', live: 'none' },
  short000002: { duration: 'PT5M', live: 'none' },
  long0000001: { duration: 'PT1H2M', live: 'none' },
  old00000001: { duration: 'PT6M', live: 'none' },
};

function deps(over: Partial<YoutubeDeps> = {}): YoutubeDeps & { aiCalls: AiRequest[] } {
  const aiCalls: AiRequest[] = [];
  return {
    aiCalls,
    fetchFeed: async () => feed(ITEMS),
    fetchDetails: async (ids) => new Map(ids.filter((id) => DETAILS[id]).map((id) => [id, { durationSec: parseIsoDuration(DETAILS[id]!.duration), liveStatus: DETAILS[id]!.live }])),
    ai: null,
    ...over,
  };
}

const fakeAi = (answer: { index: number | null; reason: string }, calls: AiRequest[]): AiProvider => ({
  name: 'fake',
  complete: async (req) => {
    calls.push(req);
    return JSON.stringify(answer);
  },
});

let ctx: AppContext;
beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', youtubeChannelIds: [CH], youtubeApiKey: 'clave-de-prueba' }), { now: () => NOW });
});

describe('duración ISO de YouTube', () => {
  it('convierte a segundos', () => {
    expect(parseIsoDuration('PT14M3S')).toBe(843);
    expect(parseIsoDuration('PT1H2M')).toBe(3720);
    expect(parseIsoDuration('P0D')).toBe(0);
    expect(parseIsoDuration('raro')).toBeNull();
  });
});

describe('candidatos a vídeo corto', () => {
  it('solo recientes, no en directo y entre 1 y 15 minutos', () => {
    const v = (id: string, hoursAgo: number, durationSec: number | null, liveStatus: Video['liveStatus']) =>
      ({ id, title: id, url: id, publishedAt: new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString(), durationSec, liveStatus }) as Video;
    const list = [v('ok', 2, 600, 'none'), v('directo', 1, 0, 'live'), v('largo', 2, 1200, 'none'), v('viejo', 30, 300, 'none'), v('short', 2, 40, 'none'), v('sin-datos', 2, null, null)];
    expect(shortCandidates(list, NOW).map((x) => x.id)).toEqual(['ok']);
  });
});

describe('vídeo destacado', () => {
  it('guarda duración y directo, y la IA elige el vídeo corto relevante', async () => {
    const d = deps();
    d.ai = fakeAi({ index: 0, reason: 'Una subida de tipos afecta a hipotecas y bolsa' }, d.aiCalls);
    const run = await syncYoutube(ctx, d);
    expect(run.status).toBe('ok');
    const live = ctx.repos.videos.list().find((x) => x.url.endsWith('live0000001'))!;
    expect(live).toMatchObject({ liveStatus: 'live', durationSec: 0 });
    const f = ctx.kv.get<{ url: string; kind: string; reason: string; by: string }>('youtubeFeatured')!;
    // La IA solo ve los cortos recientes (ni el directo, ni el largo, ni el de ayer).
    expect(d.aiCalls[0]!.messages[0]!.content).toContain('El BCE sube los tipos');
    expect(d.aiCalls[0]!.messages[0]!.content).not.toContain('Mercados en vivo');
    expect(d.aiCalls[0]!.messages[0]!.content).not.toContain('Análisis largo');
    expect(f).toMatchObject({ url: 'https://www.youtube.com/watch?v=short000001', kind: 'short', by: 'ia', reason: 'Una subida de tipos afecta a hipotecas y bolsa' });
  });

  it('si la IA no ve ninguno interesante, pone el directo', async () => {
    const d = deps();
    d.ai = fakeAi({ index: null, reason: 'Nada relevante' }, d.aiCalls);
    await syncYoutube(ctx, d);
    expect(ctx.kv.get<{ url: string; kind: string }>('youtubeFeatured')).toMatchObject({ url: 'https://www.youtube.com/watch?v=live0000001', kind: 'live' });
  });

  it('no vuelve a preguntar a la IA antes de 3 horas', async () => {
    const d = deps();
    d.ai = fakeAi({ index: 0, reason: 'Tipos' }, d.aiCalls);
    await syncYoutube(ctx, d);
    await syncYoutube(ctx, d);
    expect(d.aiCalls).toHaveLength(1);
    expect(ctx.kv.get<{ url: string }>('youtubeFeatured')!.url).toBe('https://www.youtube.com/watch?v=short000001');
  });

  it('sin IA usa palabras clave económicas', async () => {
    await syncYoutube(ctx, deps());
    expect(ctx.kv.get<{ url: string; by: string }>('youtubeFeatured')).toMatchObject({ url: 'https://www.youtube.com/watch?v=short000001', by: 'palabras' });
  });

  it('si la IA falla, usa palabras clave y no rompe la sincronización', async () => {
    const d = deps();
    d.ai = { name: 'rota', complete: async () => { throw new Error('caída'); } };
    const run = await syncYoutube(ctx, d);
    expect(run.status).toBe('ok');
    expect(ctx.kv.get<{ by: string }>('youtubeFeatured')!.by).toBe('palabras');
  });

  it('sin clave de API no hay duración: muestra el vídeo más reciente y lo avisa', async () => {
    ctx.config.youtubeApiKey = undefined;
    const d = deps();
    d.ai = fakeAi({ index: 0, reason: 'x' }, d.aiCalls);
    const run = await syncYoutube(ctx, d);
    expect(d.aiCalls).toHaveLength(0);
    expect(ctx.kv.get<{ url: string; kind: string }>('youtubeFeatured')).toMatchObject({ url: 'https://www.youtube.com/watch?v=live0000001', kind: 'latest' });
    expect(run.message).toMatch(/YOUTUBE_API_KEY/);
  });

  it('si el vídeo que eligió la IA ya no es candidato, usa palabras clave sin volver a llamarla', async () => {
    const d = deps();
    d.ai = fakeAi({ index: 1, reason: 'Fútbol' }, d.aiCalls);
    await syncYoutube(ctx, d);
    // Ya no aparece en el canal y se ha quedado fuera de la ventana de 24 horas.
    ctx.db.prepare("UPDATE videos SET published_at = '2026-10-20T00:00:00Z' WHERE url LIKE '%short000002'").run();
    await syncYoutube(ctx, { ...d, fetchFeed: async () => feed(ITEMS.filter((i) => i.id !== 'short000002')) });
    expect(d.aiCalls).toHaveLength(1);
    expect(ctx.kv.get<{ url: string; by: string }>('youtubeFeatured')).toMatchObject({ url: 'https://www.youtube.com/watch?v=short000001', by: 'palabras' });
  });

  it('tras un fallo de la IA espera 15 minutos antes de volver a intentarlo', async () => {
    let calls = 0;
    const d = deps();
    d.ai = { name: 'rota', complete: async () => { calls++; throw new Error('caída'); } };
    await syncYoutube(ctx, d);
    await syncYoutube(ctx, d);
    expect(calls).toBe(1);
  });

  it('refresca un directo guardado aunque ya no salga en el canal', async () => {
    await syncYoutube(ctx, deps());
    const fetched: string[][] = [];
    DETAILS.live0000001 = { duration: 'PT3H', live: 'none' };
    try {
      await syncYoutube(ctx, deps({
        fetchFeed: async () => feed(ITEMS.filter((i) => i.id !== 'live0000001')),
        fetchDetails: async (ids) => {
          fetched.push(ids);
          return new Map(ids.map((id) => [id, { durationSec: parseIsoDuration(DETAILS[id]!.duration), liveStatus: DETAILS[id]!.live }]));
        },
      }));
      expect(fetched[0]).toContain('live0000001');
      expect(ctx.repos.videos.list().find((x) => x.url.endsWith('live0000001'))!.liveStatus).toBe('none');
    } finally {
      DETAILS.live0000001 = { duration: 'P0D', live: 'live' };
    }
  });

  it('no destaca como directo uno de hace más de 48 horas', async () => {
    const d = deps();
    d.ai = fakeAi({ index: null, reason: 'Nada' }, d.aiCalls);
    await syncYoutube(ctx, d);
    ctx.db.prepare("UPDATE videos SET published_at = '2026-10-20T00:00:00Z' WHERE url LIKE '%live0000001'").run();
    ctx.kv.delete('youtubeAiPick');
    await syncYoutube(ctx, { ...d, fetchFeed: async () => feed(ITEMS.filter((i) => i.id !== 'live0000001')), fetchDetails: async () => new Map() });
    expect(ctx.kv.get<{ kind: string }>('youtubeFeatured')!.kind).not.toBe('live');
  });

  it('actualiza el estado de directo de un vídeo ya guardado', async () => {
    await syncYoutube(ctx, deps());
    DETAILS.live0000001 = { duration: 'PT2H', live: 'none' };
    try {
      await syncYoutube(ctx, deps());
      expect(ctx.repos.videos.list().find((x) => x.url.endsWith('live0000001'))).toMatchObject({ liveStatus: 'none', durationSec: 7200 });
    } finally {
      DETAILS.live0000001 = { duration: 'P0D', live: 'live' };
    }
  });
});
