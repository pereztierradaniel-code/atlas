import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { sleepFromSamples } from '../src/shared/logic/appleSleep';

const TZ = 'Europe/Madrid';

describe('sueño desde Salud del iPhone', () => {
  const s = (start: string, end: string, value: string) => ({ start, end, value });
  it('une las fases dormidas de la noche y toma la fecha de la mañana', () => {
    const r = sleepFromSamples(
      [
        s('2026-12-03T23:40:00+01:00', '2026-12-04T00:05:00+01:00', 'En cama'),
        s('2026-12-04T00:05:00+01:00', '2026-12-04T02:00:00+01:00', 'Núcleo'),
        s('2026-12-04T02:00:00+01:00', '2026-12-04T02:20:00+01:00', 'Despierto'),
        s('2026-12-04T02:20:00+01:00', '2026-12-04T04:00:00+01:00', 'Profundo'),
        s('2026-12-04T04:00:00+01:00', '2026-12-04T07:30:00+01:00', 'REM'),
        s('2026-12-03T15:00:00+01:00', '2026-12-03T15:30:00+01:00', 'Core'), // siesta: otra sesión, más corta
      ],
      TZ,
    );
    expect(r).toEqual({ date: '2026-12-04', bedTime: '2026-12-03T23:05:00.000Z', wakeTime: '2026-12-04T06:30:00.000Z', minutes: 445 });
  });
  it('si solo hay «en cama», usa eso', () => {
    const r = sleepFromSamples([s('2026-12-03T23:00:00Z', '2026-12-04T06:00:00Z', 'InBed')], TZ);
    expect(r?.minutes).toBe(420);
  });
  it('sin muestras válidas devuelve null', () => {
    expect(sleepFromSamples([], TZ)).toBeNull();
    expect(sleepFromSamples([s('x', 'y', 'Core')], TZ)).toBeNull();
    expect(sleepFromSamples([s('2026-12-04T06:00:00Z', '2026-12-04T05:00:00Z', 'Core')], TZ)).toBeNull();
  });
});

let ctx: AppContext;
let app: Hono;
const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = H) {
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const bearer = (t: string) => ({ 'content-type': 'application/json', host: '127.0.0.1:4310', authorization: `Bearer ${t}` });
const noche = { samples: [{ start: '2026-12-03T23:10:00Z', end: '2026-12-04T06:40:00Z', value: 'Core' }] };

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: TZ });
  app = createApp(ctx, { ai: null });
});

describe('acceso del iPhone', () => {
  it('sin código configurado o con código malo, 401', async () => {
    expect((await call('POST', '/ios/sleep', noche, bearer('x'.repeat(43)))).status).toBe(401);
    await call('POST', '/api/ios/token');
    expect((await call('POST', '/ios/sleep', noche, bearer('y'.repeat(43)))).status).toBe(401);
    expect((await call('GET', '/ios/widget', undefined, { host: '127.0.0.1:4310' })).status).toBe(401);
  });

  it('el código se ve una vez, no se guarda en claro y se puede revocar', async () => {
    const g = await call('POST', '/api/ios/token');
    expect(g.status).toBe(201);
    expect(g.body.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(JSON.stringify(ctx.kv.get('ios.token'))).not.toContain(g.body.token);
    const st = await call('GET', '/api/ios/token');
    expect(st.body).toMatchObject({ configured: true });
    expect(st.body.token).toBeUndefined();
    expect((await call('GET', '/ios/widget', undefined, bearer(g.body.token))).status).toBe(200);
    expect((await call('DELETE', '/api/ios/token')).status).toBe(204);
    expect((await call('GET', '/ios/widget', undefined, bearer(g.body.token))).status).toBe(401);
  });

  it('generar el código exige la sesión normal (cabecera anti-CSRF)', async () => {
    expect((await call('POST', '/api/ios/token', undefined, { host: '127.0.0.1:4310' })).status).toBe(403);
  });

  it('guarda la noche como registro del dispositivo y no pisa uno manual', async () => {
    const { body } = await call('POST', '/api/ios/token');
    const r = await call('POST', '/ios/sleep', noche, bearer(body.token));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ date: '2026-12-04', minutes: 450 });
    expect(ctx.repos.sleep.list()).toMatchObject([{ date: '2026-12-04', origin: 'device' }]);
    // Repetir actualiza el mismo día
    expect((await call('POST', '/ios/sleep', noche, bearer(body.token))).status).toBe(200);
    expect(ctx.repos.sleep.list()).toHaveLength(1);
    // Un registro manual no se pisa
    ctx.repos.sleep.update(ctx.repos.sleep.list()[0]!.id, { origin: 'manual' });
    expect((await call('POST', '/ios/sleep', noche, bearer(body.token))).status).toBe(409);
  });

  it('rechaza cuerpos no válidos', async () => {
    const { body } = await call('POST', '/api/ios/token');
    expect((await call('POST', '/ios/sleep', { samples: 'no' }, bearer(body.token))).status).toBe(400);
    expect((await call('POST', '/ios/sleep', { samples: [] }, bearer(body.token))).status).toBe(422);
  });

  it('el widget da un resumen corto', async () => {
    const { body } = await call('POST', '/api/ios/token');
    const w = await call('GET', '/ios/widget', undefined, bearer(body.token));
    expect(w.body).toMatchObject({ daily: { done: 0, total: 10 }, tareas: { done: 0, total: 0 } });
    expect(w.body).toHaveProperty('sueno');
    expect(w.body).toHaveProperty('animo');
  });
});
