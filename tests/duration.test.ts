import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { DURACIONES, durationInterval } from '../src/shared/logic/duration';

describe('duración al completar', () => {
  it('ofrece 15, 30, 45, 60, 90 y 120 minutos', () => {
    expect(DURACIONES).toEqual([15, 30, 45, 60, 90, 120]);
  });
  it('el tiempo termina ahora y empieza tantos minutos antes', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    expect(durationInterval(45, now)).toEqual({ start: '2026-12-04T09:15:00.000Z', end: '2026-12-04T10:00:00.000Z' });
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
  app = createApp(ctx, { ai: null });
});

describe('duración: API', () => {
  it('crea un registro de tiempo de la tarea y se puede deshacer', async () => {
    const p = ctx.repos.projects.insert({ name: 'Web', description: null, color: '#3d7bff', archived: false });
    const t = ctx.repos.tasks.insert({ title: 'Portada', status: 'completada', priority: 'media', projectId: p.id, notes: null, dueDate: null, dueTime: null, weight: 1, completedAt: null });
    const r = await call('POST', `/api/tasks/${t.id}/duration`, { minutes: 90 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ taskId: t.id, projectId: p.id, origin: 'duracion', category: 'trabajo' });
    expect(Date.parse(r.body.end) - Date.parse(r.body.start)).toBe(90 * 60_000);
    expect((await call('DELETE', `/api/timeEntries/${r.body.id}`)).status).toBe(204);
  });
  it('valida de 1 a 720 minutos enteros', async () => {
    const t = ctx.repos.tasks.insert({ title: 'x', status: 'completada', priority: 'media', projectId: null, notes: null, dueDate: null, dueTime: null, weight: 1, completedAt: null });
    for (const minutes of [0, 721, 1.5, '30']) expect((await call('POST', `/api/tasks/${t.id}/duration`, { minutes })).status).toBe(400);
    expect((await call('POST', '/api/tasks/nope/duration', { minutes: 30 })).status).toBe(404);
  });
});
