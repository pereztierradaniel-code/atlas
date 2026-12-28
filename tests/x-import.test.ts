import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { cliEnv, parseTweets, syncX, type XRunner } from '../src/server/integrations/x';

// Salida inventada con la forma de `twitter user-posts <cuenta> --json` (twitter-cli 0.8.5).
const tweet = (id: string, screenName: string, text: string, createdAtISO: string, isRetweet = false) => ({
  id, text, author: { id: '1', name: `Nombre ${screenName}`, screenName, profileImageUrl: '', verified: true },
  metrics: { likes: 1, retweets: 0, replies: 0, quotes: 0, views: 10, bookmarks: 0 },
  createdAt: 'x', createdAtLocal: 'x', createdAtISO, media: [], urls: [], isRetweet, retweetedBy: isRetweet ? 'otra' : null, lang: 'en', score: 0,
});
const ok = (data: unknown[]) => ({ ok: true, schema_version: '1', data });
const NOW = new Date('2026-10-23T12:00:00Z');

let ctx: AppContext;
let clock: Date;
beforeEach(() => {
  clock = NOW;
  ctx = createContext(
    loadConfig({ databasePath: ':memory:', xAccounts: ['DeItaone', 'federalreserve'], twitter: { authToken: 'token-de-prueba', ct0: 'ct0-de-prueba', cli: 'twitter' } }),
    { now: () => clock },
  );
});

const num = (h: string) => String([...h].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 1_000_000_000);
const runner = (calls: string[]): XRunner => async (handle) => {
  calls.push(handle);
  return ok([
    tweet(`${num(handle)}1`, handle, `*FED CUTS RATES BY 25 BPS (${handle})`, '2026-10-23T11:58:00Z'),
    tweet(`${num(handle)}2`, 'otra', 'Retuit de otra cuenta', '2026-10-23T11:50:00Z', true),
  ]);
};

describe('salida de twitter-cli', () => {
  it('convierte las publicaciones y omite los retuits', () => {
    const posts = parseTweets(ok([tweet('99', 'DeItaone', 'Titular', '2026-10-23T11:00:00Z'), tweet('100', 'x', 'RT', '2026-10-23T10:00:00Z', true)]));
    expect(posts).toEqual([{ id: '99', author: 'Nombre DeItaone', handle: '@DeItaone', text: 'Titular', url: 'https://x.com/DeItaone/status/99', publishedAt: '2026-10-23T11:00:00Z' }]);
  });

  it('un error de twitter-cli se convierte en un mensaje claro', () => {
    expect(() => parseTweets({ ok: false, error: { code: 'auth', message: 'Cookie expired or invalid (HTTP 401)' } })).toThrow(/Cookie expired/);
    expect(() => parseTweets('no es json')).toThrow();
  });
});

describe('sincronización de X', () => {
  it('sin cookies no ejecuta nada y lo explica', async () => {
    ctx.config.twitter = { authToken: undefined, ct0: undefined, cli: 'twitter' };
    const calls: string[] = [];
    const run = await syncX(ctx, { run: runner(calls) });
    expect(calls).toHaveLength(0);
    expect(run.status).toBe('error');
    expect(run.message).toMatch(/TWITTER_AUTH_TOKEN/);
  });

  it('guarda las publicaciones de cada cuenta sin duplicar', async () => {
    const calls: string[] = [];
    const first = await syncX(ctx, { run: runner(calls) });
    expect(calls).toEqual(['DeItaone', 'federalreserve']);
    expect(first).toMatchObject({ status: 'ok', itemsAdded: 2 });
    clock = new Date(NOW.getTime() + 5 * 60_000);
    const again = await syncX(ctx, { run: runner(calls) });
    expect(again.itemsAdded).toBe(0);
    const posts = ctx.repos.posts.list();
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ platform: 'x', handle: '@DeItaone' });
  });

  it('al abrir la app no vuelve a leer X si se leyó hace menos de 2 minutos', async () => {
    const calls: string[] = [];
    await syncX(ctx, { run: runner(calls) });
    clock = new Date(NOW.getTime() + 60_000);
    const auto = await syncX(ctx, { run: runner(calls), auto: true });
    expect(calls).toHaveLength(2);
    expect(auto.message).toMatch(/hace menos de 2 min/);
    // El botón sí puede pasado medio minuto.
    await syncX(ctx, { run: runner(calls) });
    expect(calls).toHaveLength(4);
  });

  it('si las cookies han caducado lo dice claramente', async () => {
    const run = await syncX(ctx, { run: async () => ({ ok: false, error: { code: 'auth', message: 'Cookie expired or invalid (HTTP 401). Please re-login' } }) });
    expect(run.status).toBe('error');
    expect(run.message).toMatch(/cookies de X/i);
  });

  it('una cuenta que falla no impide leer las demás', async () => {
    const run = await syncX(ctx, {
      run: async (h) => {
        if (h === 'DeItaone') throw new Error('timeout');
        return ok([tweet('1', h, 'Comunicado', '2026-10-23T11:00:00Z')]);
      },
    });
    expect(run).toMatchObject({ status: 'ok', itemsAdded: 1 });
    expect(run.message).toMatch(/DeItaone/);
  });

  it('borra las publicaciones de más de 7 días', async () => {
    await syncX(ctx, { run: async (h) => ok([tweet(`${num(h)}0`, h, 'Antiguo', '2026-10-01T00:00:00Z'), tweet(`${num(h)}9`, h, 'Nuevo', '2026-10-23T11:00:00Z')]) });
    expect(ctx.repos.posts.list().map((p) => p.text)).toEqual(['Nuevo', 'Nuevo']);
  });
});

describe('proceso de twitter-cli', () => {
  it('recibe las cookies de X pero no otras claves del servidor', () => {
    const env = cliEnv({ authToken: 'a', ct0: 'c' }, 'C:\\aislado', { PATH: 'p', SystemRoot: 'C:\\Windows', ANTHROPIC_API_KEY: 'secreta', YOUTUBE_API_KEY: 'otra' });
    expect(env).toMatchObject({ TWITTER_AUTH_TOKEN: 'a', TWITTER_CT0: 'c', PATH: 'p', SystemRoot: 'C:\\Windows' });
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(env).not.toHaveProperty('YOUTUBE_API_KEY');
  });

  it('no puede llegar a los navegadores: su carpeta de usuario es una vacía y aislada', () => {
    const real = { PATH: 'p', USERPROFILE: 'C:\\Users\\dani', HOME: 'C:\\Users\\dani', APPDATA: 'C:\\Users\\dani\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\dani\\AppData\\Local', HOMEDRIVE: 'C:', HOMEPATH: '\\Users\\dani' };
    const env = cliEnv({ authToken: 'a', ct0: 'c' }, 'C:\\tmp\\personalos-xcli', real);
    for (const k of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA']) expect(env[k], k).toMatch(/personalos-xcli/);
    expect(env).not.toHaveProperty('HOMEDRIVE');
    expect(env).not.toHaveProperty('HOMEPATH');
    expect(Object.values(env).join(' ')).not.toMatch(/dani/);
  });

  it('dos actualizaciones a la vez comparten la misma lectura', async () => {
    const calls: string[] = [];
    const slow: XRunner = async (h) => (calls.push(h), await new Promise((r) => setTimeout(r, 30)), ok([]));
    const [a, b] = await Promise.all([syncX(ctx, { run: slow }), syncX(ctx, { run: slow })]);
    expect(calls).toEqual(['DeItaone', 'federalreserve']);
    expect(a.id).toBe(b.id);
  });

  it('al abrir la app sin X configurado no ensucia el historial de sincronizaciones', async () => {
    ctx.config.twitter = { authToken: undefined, ct0: undefined, cli: 'twitter' };
    await syncX(ctx, { run: runner([]), auto: true });
    expect((ctx.db.prepare("SELECT count(*) n FROM sync_runs WHERE integration_id = 'x'").get() as { n: number }).n).toBe(0);
  });

  it('la limpieza de antiguos solo toca X y también se hace sin cookies', async () => {
    ctx.repos.posts.insert({ isDemo: false, platform: 'x', author: 'a', handle: '@a', text: 'viejo', url: 'https://x.com/a/status/1', publishedAt: '2026-10-01T00:00:00Z' });
    ctx.config.twitter = { authToken: undefined, ct0: undefined, cli: 'twitter' };
    await syncX(ctx, { run: runner([]), auto: true });
    expect(ctx.repos.posts.list()).toHaveLength(0);
  });

  it('la API permite actualizar desde la app', async () => {
    const calls: string[] = [];
    const app = createApp(ctx, { ai: null, xRunner: runner(calls) });
    const res = await app.request('/api/posts/sync?auto=1', { method: 'POST', headers: { host: '127.0.0.1:4310', 'x-personal-os': '1' } });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
  });
});
