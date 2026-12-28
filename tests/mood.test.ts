import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { MOOD_SLOTS, slotQueToca, moodSummary } from '../src/shared/logic/mood';

const TZ = 'Europe/Madrid';

describe('ánimo: franjas', () => {
  it('son las 10, 15 y 21 h', () => {
    expect(MOOD_SLOTS).toEqual(['10', '15', '21']);
  });
  it('toca una franja durante su primera hora, en hora de Madrid', () => {
    expect(slotQueToca(new Date('2026-12-04T09:00:00Z'), TZ)).toEqual({ date: '2026-12-04', slot: '10' }); // 10:00
    expect(slotQueToca(new Date('2026-12-04T09:59:00Z'), TZ)).toEqual({ date: '2026-12-04', slot: '10' });
    expect(slotQueToca(new Date('2026-12-04T10:00:00Z'), TZ)).toBeNull(); // 11:00
    expect(slotQueToca(new Date('2026-12-04T14:30:00Z'), TZ)).toEqual({ date: '2026-12-04', slot: '15' });
    expect(slotQueToca(new Date('2026-12-04T20:05:00Z'), TZ)).toEqual({ date: '2026-12-04', slot: '21' });
    expect(slotQueToca(new Date('2026-12-04T08:59:00Z'), TZ)).toBeNull();
  });
  it('en verano también va por la hora local', () => {
    expect(slotQueToca(new Date('2026-07-01T08:10:00Z'), TZ)).toEqual({ date: '2026-07-01', slot: '10' }); // UTC+2
  });
  it('resumen de siete días: media por día y franjas vacías', () => {
    const logs = [
      { date: '2026-12-04', slot: '10' as const, mood: 4, energy: 2 },
      { date: '2026-12-04', slot: '21' as const, mood: 2, energy: 4 },
    ];
    const s = moodSummary(logs, '2026-12-04', 7);
    expect(s).toHaveLength(7);
    expect(s.at(-1)).toEqual({ date: '2026-12-04', mood: 3, energy: 3, n: 2 });
    expect(s[0]).toEqual({ date: '2026-11-28', mood: null, energy: null, n: 0 });
  });
});

let ctx: AppContext;
let app: Hono;
const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: TZ });
  app = createApp(ctx, { ai: null });
});

describe('ánimo: API', () => {
  it('guarda y corrige el registro de una franja (uno por franja)', async () => {
    expect((await call('PUT', '/api/mood', { date: '2026-12-04', slot: '10', mood: 4, energy: 3 })).status).toBe(200);
    expect((await call('PUT', '/api/mood', { date: '2026-12-04', slot: '10', mood: 2, energy: 5 })).status).toBe(200);
    const r = await call('GET', '/api/mood?from=2026-12-01&to=2026-12-04');
    expect(r.body).toHaveLength(1);
    expect(r.body[0]).toMatchObject({ date: '2026-12-04', slot: '10', mood: 2, energy: 5, origin: 'web' });
  });
  it('borra un registro', async () => {
    await call('PUT', '/api/mood', { date: '2026-12-04', slot: '15', mood: 3, energy: 3 });
    expect((await call('DELETE', '/api/mood/2026-12-04/15')).status).toBe(204);
    expect((await call('GET', '/api/mood?from=2026-12-04&to=2026-12-04')).body).toHaveLength(0);
    expect((await call('DELETE', '/api/mood/2026-12-04/15')).status).toBe(404);
  });
  it('valida 1 a 5 y la franja', async () => {
    expect((await call('PUT', '/api/mood', { date: '2026-12-04', slot: '10', mood: 6, energy: 3 })).status).toBe(400);
    expect((await call('PUT', '/api/mood', { date: '2026-12-04', slot: '12', mood: 3, energy: 3 })).status).toBe(400);
    expect((await call('PUT', '/api/mood', { date: 'ayer', slot: '10', mood: 3, energy: 3 })).status).toBe(400);
    expect((await call('GET', '/api/mood?from=2020-01-01&to=2026-12-04')).status).toBe(400);
  });
});
