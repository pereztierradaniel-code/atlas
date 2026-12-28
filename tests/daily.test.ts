import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { autoDone, dailyLevel, resolveCheck, DAILY_SEED, type AutoData } from '../src/shared/logic/daily';
import { todayIn } from '../src/shared/time';

const TZ = 'Europe/Madrid';
const base: AutoData = { tz: TZ, now: Date.parse('2026-12-10T12:00:00Z'), sessions: [], timeEntries: [], protein: {}, sleep: [], plans: [] };
const d = (o: Partial<AutoData>): AutoData => ({ ...base, ...o });

describe('daily: reglas automáticas', () => {
  it('gimnasio: cuenta una sesión terminada ese día', () => {
    expect(autoDone('gimnasio', '2026-12-04', d({ sessions: [{ date: '2026-12-04', status: 'completada' }] }))).toBe(true);
    expect(autoDone('gimnasio', '2026-12-04', d({ sessions: [{ date: '2026-12-04', status: 'en_curso' }] }))).toBe(false);
    expect(autoDone('gimnasio', '2026-12-04', d({ sessions: [{ date: '2026-12-03', status: 'completada' }] }))).toBe(false);
  });

  it('proyectos: 60 min con proyecto, lo solapado cuenta una vez', () => {
    // Madrid en invierno = UTC+1
    const solapados = [
      { start: '2026-12-04T09:00:00Z', end: '2026-12-04T09:40:00Z', projectId: 'p' },
      { start: '2026-12-04T09:20:00Z', end: '2026-12-04T10:00:00Z', projectId: 'q' },
    ];
    expect(autoDone('proyectos', '2026-12-04', d({ timeEntries: solapados }))).toBe(true);
    const corto = [
      { start: '2026-12-04T09:00:00Z', end: '2026-12-04T09:30:00Z', projectId: 'p' },
      { start: '2026-12-04T09:10:00Z', end: '2026-12-04T09:50:00Z', projectId: 'p' },
    ];
    expect(autoDone('proyectos', '2026-12-04', d({ timeEntries: corto }))).toBe(false);
    const sinProyecto = [{ start: '2026-12-04T09:00:00Z', end: '2026-12-04T11:00:00Z', projectId: null }];
    expect(autoDone('proyectos', '2026-12-04', d({ timeEntries: sinProyecto }))).toBe(false);
  });

  it('proyectos: lo que cruza la medianoche se reparte por días', () => {
    // 22:30 a 00:30 hora de Madrid: 1 h 30 el día 4 y 30 min el día 5
    const e = [{ start: '2026-12-04T21:30:00Z', end: '2026-12-04T23:30:00Z', projectId: 'p' }];
    expect(autoDone('proyectos', '2026-12-04', d({ timeEntries: e }))).toBe(true);
    expect(autoDone('proyectos', '2026-12-05', d({ timeEntries: e }))).toBe(false);
  });

  it('proyectos: un cronómetro en marcha cuenta hasta ahora', () => {
    const e = [{ start: '2026-12-10T10:30:00Z', end: null, projectId: 'p' }];
    expect(autoDone('proyectos', '2026-12-10', d({ timeEntries: e }))).toBe(true);
  });

  it('proteína: 150 g o más', () => {
    expect(autoDone('proteina', '2026-12-04', d({ protein: { '2026-12-04': 150 } }))).toBe(true);
    expect(autoDone('proteina', '2026-12-04', d({ protein: { '2026-12-04': 149.9 } }))).toBe(false);
    expect(autoDone('proteina', '2026-12-04', d({}))).toBe(false);
  });

  it('planificar: un plan aceptado ese día', () => {
    expect(autoDone('plan', '2026-12-04', d({ plans: ['2026-12-04'] }))).toBe(true);
    expect(autoDone('plan', '2026-12-04', d({}))).toBe(false);
  });

  it('sueno: cuenta la noche que termina ese día si dura entre 7 y 9 h', () => {
    const noche = (h: number) => [{ date: '2026-12-04', bedTime: '2026-12-03T23:00:00.000Z', wakeTime: new Date(Date.parse('2026-12-03T23:00:00.000Z') + h * 3_600_000).toISOString() }];
    expect(autoDone('sueno', '2026-12-04', d({ sleep: noche(8) }))).toBe(true);
    expect(autoDone('sueno', '2026-12-04', d({ sleep: noche(6.5) }))).toBe(false);
    expect(autoDone('sueno', '2026-12-04', d({ sleep: noche(10) }))).toBe(false);
    expect(autoDone('sueno', '2026-12-05', d({ sleep: noche(8) }))).toBe(false);
  });

  it('lo marcado a mano gana a lo automático, en los dos sentidos', () => {
    expect(resolveCheck({ done: false }, true)).toEqual({ done: false, origin: 'manual' });
    expect(resolveCheck({ done: true }, false)).toEqual({ done: true, origin: 'manual' });
    expect(resolveCheck(undefined, true)).toEqual({ done: true, origin: 'auto' });
    expect(resolveCheck(undefined, false)).toEqual({ done: false, origin: null });
    expect(resolveCheck(undefined, null)).toEqual({ done: false, origin: null });
  });

  it('nivel del mapa de calor de 0 a 5', () => {
    expect(dailyLevel(0, 9)).toBe(0);
    expect(dailyLevel(1, 9)).toBe(1);
    expect(dailyLevel(9, 9)).toBe(5);
    expect(dailyLevel(5, 9)).toBe(3);
    expect(dailyLevel(0, 0)).toBe(0);
  });

  it('la siembra son las 10 tareas de Dani, 3 automáticas', () => {
    expect(DAILY_SEED).toHaveLength(10);
    expect(DAILY_SEED.filter((t) => t.autoRule).map((t) => t.autoRule).sort()).toEqual(['gimnasio', 'proyectos', 'sueno']);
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

describe('daily: API', () => {
  it('siembra las 9 tareas la primera vez y devuelve 14 días por defecto', async () => {
    const r = await call('GET', '/api/daily');
    expect(r.status).toBe(200);
    expect(r.body.tasks).toHaveLength(10);
    expect(r.body.days).toHaveLength(14);
    expect(r.body.days.at(-1).date).toBe(todayIn(TZ));
  });

  it('marca a mano, y con done null vuelve a lo automático', async () => {
    const { body } = await call('GET', '/api/daily');
    const creatina = body.tasks.find((t: { title: string }) => t.title === 'Creatina');
    const hoy = todayIn(TZ);
    expect((await call('PUT', '/api/daily/check', { taskId: creatina.id, date: hoy, done: true })).status).toBe(200);
    let g = await call('GET', `/api/daily?from=${hoy}&to=${hoy}`);
    expect(g.body.days[0].checks[creatina.id]).toEqual({ done: true, origin: 'manual' });
    expect(g.body.days[0].done).toBe(1);
    await call('PUT', '/api/daily/check', { taskId: creatina.id, date: hoy, done: null });
    g = await call('GET', `/api/daily?from=${hoy}&to=${hoy}`);
    expect(g.body.days[0].checks[creatina.id]).toEqual({ done: false, origin: null });
  });

  it('el gimnasio se marca solo con una sesión terminada', async () => {
    const hoy = todayIn(TZ);
    await call('GET', '/api/daily');
    ctx.repos.sessions.insert({ title: 'Pierna', date: hoy, status: 'completada', routineId: null, notes: null });
    const g = await call('GET', `/api/daily?from=${hoy}&to=${hoy}`);
    const gym = g.body.tasks.find((t: { autoRule: string }) => t.autoRule === 'gimnasio');
    expect(g.body.days[0].checks[gym.id]).toEqual({ done: true, origin: 'auto' });
  });

  it('crea, renombra, archiva y borra tareas; no vuelve a sembrar', async () => {
    const { body } = await call('GET', '/api/daily');
    const c = await call('POST', '/api/daily/tasks', { title: 'Leer 20 min' });
    expect(c.status).toBe(201);
    expect(c.body.position).toBe(10);
    const p = await call('PATCH', `/api/daily/tasks/${c.body.id}`, { title: 'Leer 30 min', archived: true });
    expect(p.body).toMatchObject({ title: 'Leer 30 min', archived: true });
    expect((await call('GET', '/api/daily')).body.tasks).toHaveLength(10); // archivada no sale
    for (const t of [...body.tasks, c.body]) expect((await call('DELETE', `/api/daily/tasks/${t.id}`)).status).toBe(204);
    expect((await call('GET', '/api/daily')).body.tasks).toHaveLength(0);
  });

  it('valida la entrada', async () => {
    expect((await call('POST', '/api/daily/tasks', { title: '' })).status).toBe(400);
    expect((await call('POST', '/api/daily/tasks', { title: 'x', autoRule: 'inventada' })).status).toBe(400);
    expect((await call('PUT', '/api/daily/check', { taskId: 'nope', date: '2026-12-04', done: true })).status).toBe(404);
    const { body } = await call('GET', '/api/daily');
    expect((await call('PUT', '/api/daily/check', { taskId: body.tasks[0].id, date: '4/12/2026', done: true })).status).toBe(400);
    expect((await call('GET', '/api/daily?from=2020-01-01&to=2026-12-04')).status).toBe(400);
    expect((await call('PATCH', '/api/daily/tasks/nope', { title: 'x' })).status).toBe(404);
  });
});
