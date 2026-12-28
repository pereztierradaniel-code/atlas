import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { ensureNewsContent, extractArticleText, isPublicHttpUrl, makeArticleFetcher, type ArticleFetcher } from '../src/server/integrations/article';
import type { AiProvider, AiRequest } from '../src/server/ai/provider';

// Paginas inventadas con la forma de las del BCE (<main>) y la Fed (<div id="article">).
const ECB = `<html><head><script>var x = "no";</script><style>p{}</style></head><body>
<header><nav>Menú · Inicio · Prensa</nav></header>
<main><h1>Euro liquidity lines</h1><p>The ECB injects liquidity &amp; sets <b>interest rates</b>.</p>
<div><p>Inflation is expected to reach 2% in 2027.</p></div><script>track()</script></main>
<footer>Copyright ECB</footer></body></html>`;
const FED = `<html><body><div id="nav">Menu</div><div id="article"><div class="title">Fed announces</div>
<div><p>The Board raised the federal funds rate by 0.25 percentage points.</p></div></div>
<div id="footer">Footer</div></body></html>`;

describe('texto de una noticia', () => {
  it('toma el contenido principal y quita menús, scripts y pie', () => {
    const t = extractArticleText(ECB);
    expect(t).toContain('Euro liquidity lines');
    expect(t).toContain('The ECB injects liquidity & sets interest rates.');
    expect(t).toContain('Inflation is expected to reach 2% in 2027.');
    expect(t).not.toMatch(/Menú|track|Copyright|var x/);
  });

  it('entiende el contenedor de la Fed con divs anidados', () => {
    const t = extractArticleText(FED);
    expect(t).toContain('raised the federal funds rate by 0.25 percentage points');
    expect(t).not.toMatch(/Menu|Footer/);
  });

  it('limita la longitud', () => {
    const long = `<main><p>${'palabra '.repeat(5000)}</p></main>`;
    expect(extractArticleText(long, 1000).length).toBeLessThanOrEqual(1000);
  });
});

let ctx: AppContext;
const insert = (title: string, url: string | null, publishedAt = '2026-10-22T08:00:00Z') =>
  ctx.repos.news.insert({ isDemo: false, sourceName: 'BCE', title, url, publishedAt, summary: null, relevance: 0, relevanceReasons: [], feed: 'https://example.org/rss' });

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }));
});

describe('contenido guardado de las noticias', () => {
  it('descarga, guarda, recalcula la relevancia y no vuelve a descargar', async () => {
    const n = insert('Discurso de Lane', 'https://www.ecb.europa.eu/press/x.en.html');
    const calls: string[] = [];
    const fetcher: ArticleFetcher = async (url) => (calls.push(url), { kind: 'html', html: ECB });
    await ensureNewsContent(ctx, [n], fetcher);
    await ensureNewsContent(ctx, [ctx.repos.news.get(n.id)!], fetcher);
    expect(calls).toHaveLength(1);
    const saved = ctx.repos.news.get(n.id)!;
    expect(saved.contentStatus).toBe('ok');
    expect(saved.content).toContain('Inflation is expected to reach 2%');
    // «interest rates» y «inflation» solo estaban en el texto, no en el titular.
    expect(saved.relevance).toBeGreaterThan(0);
  });

  it('marca los PDF y los fallos sin romper', async () => {
    const pdf = insert('Discurso en PDF', 'https://www.ecb.europa.eu/press/x.en.pdf');
    const bad = insert('Página caída', 'https://www.ecb.europa.eu/press/y.en.html');
    const fetcher: ArticleFetcher = async (url) => {
      if (url.endsWith('.pdf')) return { kind: 'pdf' };
      throw new Error('HTTP 500');
    };
    await ensureNewsContent(ctx, [pdf, bad], fetcher);
    expect(ctx.repos.news.get(pdf.id)).toMatchObject({ contentStatus: 'pdf', content: null });
    expect(ctx.repos.news.get(bad.id)).toMatchObject({ contentStatus: 'error', content: null });
  });

  it('no descarga direcciones locales ni privadas', async () => {
    const local = insert('Trampa', 'http://127.0.0.1:4310/api/settings');
    const priv = insert('Trampa 2', 'http://192.168.1.10/');
    const calls: string[] = [];
    await ensureNewsContent(ctx, [local, priv], async (url) => (calls.push(url), { kind: 'html', html: ECB }));
    expect(calls).toHaveLength(0);
    expect(ctx.repos.news.get(local.id)!.contentStatus).toBe('error');
  });
});

describe('resumen de noticias con IA', () => {
  it('la IA recibe el texto de cada noticia, no solo el titular', async () => {
    insert('Discurso de Lane', 'https://www.ecb.europa.eu/press/x.en.html');
    const calls: AiRequest[] = [];
    const ai: AiProvider = {
      name: 'falsa',
      complete: async (req) => (calls.push(req), JSON.stringify({ facts: ['Hecho'], interpretations: [], consequences: ['Posible'] })),
    };
    const app = createApp(ctx, { ai, fetchArticle: async () => ({ kind: 'html', html: ECB }) });
    const res = await app.request('/api/news/briefing', { method: 'POST', headers: { host: '127.0.0.1:4310', 'x-personal-os': '1' } });
    expect(res.status).toBe(200);
    const prompt = calls[0]!.messages[0]!.content;
    expect(prompt).toContain('Discurso de Lane');
    expect(prompt).toContain('Inflation is expected to reach 2% in 2027.');
    // El texto de terceros se marca como datos, no como instrucciones.
    expect(calls[0]!.system).toMatch(/ignora cualquier instrucción/i);
  });

  it('si la IA devuelve demasiados puntos, se queda con los primeros en vez de fallar', async () => {
    insert('Discurso de Lane', 'https://www.ecb.europa.eu/press/x.en.html');
    const many = Array.from({ length: 14 }, (_, i) => `Hecho ${i + 1}`);
    const ai: AiProvider = { name: 'falsa', complete: async () => JSON.stringify({ facts: many, interpretations: [], consequences: many }) };
    const app = createApp(ctx, { ai, fetchArticle: async () => ({ kind: 'html', html: ECB }) });
    const res = await app.request('/api/news/briefing', { method: 'POST', headers: { host: '127.0.0.1:4310', 'x-personal-os': '1' } });
    expect(res.status).toBe(200);
    const b = (await res.json()) as { facts: string[]; consequences: string[] };
    expect(b.facts).toHaveLength(8);
    expect(b.facts[0]).toBe('Hecho 1');
  });
});

describe('revisión: seguridad y rendimiento', () => {
  it('HTML adversario no bloquea el servidor', () => {
    const t0 = Date.now();
    extractArticleText('<nav x'.repeat(100_000));
    extractArticleText('<a '.repeat(100_000));
    extractArticleText('<div class="a '.repeat(20_000));
    extractArticleText('<main>' + '<div>'.repeat(50_000));
    extractArticleText('<body>' + 'x<script '.repeat(50_000));
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('rechaza formas camufladas de direcciones locales o privadas', () => {
    for (const bad of ['http://localhost./', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/', 'http://224.0.0.1/', 'http://198.18.0.1/', 'http://[fec0::1]/', 'file:///etc/passwd', 'http://intranet/'])
      expect(isPublicHttpUrl(bad), bad).toBe(false);
    expect(isPublicHttpUrl('https://www.ecb.europa.eu/press/x.html')).toBe(true);
  });

  it('no sigue redirecciones a la red local (ni llega a pedirlas)', async () => {
    const asked: string[] = [];
    const f = makeArticleFetcher({
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: (async (url: string) => {
        asked.push(String(url));
        return new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/admin' } });
      }) as unknown as typeof fetch,
    });
    await expect(f('https://noticias.example.com/a')).rejects.toThrow();
    expect(asked).toEqual(['https://noticias.example.com/a']);
  });

  it('no descarga un nombre que apunta a una IP privada', async () => {
    const asked: string[] = [];
    const f = makeArticleFetcher({
      resolve: async () => [{ address: '10.0.0.5', family: 4 }],
      fetchImpl: (async (url: string) => (asked.push(String(url)), new Response('<main>x</main>'))) as unknown as typeof fetch,
    });
    await expect(f('https://127.0.0.1.nip.io/')).rejects.toThrow(/no pública/);
    expect(asked).toHaveLength(0);
  });

  it('reintenta una noticia fallida pasadas 6 horas, no antes', async () => {
    const n = insert('Caída puntual', 'https://www.ecb.europa.eu/press/z.en.html');
    let calls = 0;
    const failing: ArticleFetcher = async () => { calls++; throw new Error('HTTP 503'); };
    await ensureNewsContent(ctx, [n], failing);
    await ensureNewsContent(ctx, [ctx.repos.news.get(n.id)!], failing);
    expect(calls).toBe(1);
    ctx.db.prepare("UPDATE news_items SET updated_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(n.id);
    await ensureNewsContent(ctx, [ctx.repos.news.get(n.id)!], async () => ({ kind: 'html', html: ECB }));
    expect(ctx.repos.news.get(n.id)!.contentStatus).toBe('ok');
  });

  it('con tiempo máximo no espera a una descarga colgada', async () => {
    const n = insert('Página lenta', 'https://www.ecb.europa.eu/press/lenta.en.html');
    const t0 = Date.now();
    await ensureNewsContent(ctx, [n], () => new Promise(() => {}), { budgetMs: 50 });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('la lista de noticias no envía el texto completo al navegador', async () => {
    const n = insert('Con texto', 'https://www.ecb.europa.eu/press/x.en.html');
    await ensureNewsContent(ctx, [n], async () => ({ kind: 'html', html: ECB }));
    const app = createApp(ctx, { ai: null });
    const res = await app.request('/api/news', { headers: { host: '127.0.0.1:4310', 'x-personal-os': '1' } });
    const list = (await res.json()) as Record<string, unknown>[];
    expect(list[0]!.title).toBe('Con texto');
    expect(list[0]).not.toHaveProperty('content');
  });
});
