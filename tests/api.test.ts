import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { seedDemo } from '../src/server/demo/seed';
import { syncNews } from '../src/server/integrations/registry';
import { parseFeed } from '../src/server/integrations/rss';

let ctx: AppContext;
let app: Hono;

const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = H) {
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
  app = createApp(ctx, { ai: null });
});

describe('seguridad', () => {
  it('rechaza escrituras sin la cabecera anti-CSRF', async () => {
    const r = await call('POST', '/api/tasks', { title: 'x' }, { 'content-type': 'application/json', host: '127.0.0.1' });
    expect(r.status).toBe(403);
  });
  it('rechaza origenes externos', async () => {
    const r = await call('POST', '/api/tasks', { title: 'x' }, { ...H, origin: 'https://evil.example' });
    expect(r.status).toBe(403);
  });
  it('rechaza cabeceras Host ajenas (DNS rebinding)', async () => {
    const r = await call('GET', '/api/tasks', undefined, { host: 'evil.example' });
    expect(r.status).toBe(403);
  });
  it('anade cabeceras de seguridad', async () => {
    const res = await app.request('/api/health', { headers: { host: 'localhost:4310' } });
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });
});

describe('validacion y CRUD', () => {
  it('valida y devuelve errores por campo', async () => {
    const r = await call('POST', '/api/tasks', { title: '', dueDate: '20-10-2026' });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.details.fields)).toEqual(expect.arrayContaining(['title', 'dueDate']));
  });
  it('crea, completa y reabre una tarea con fecha de finalizacion', async () => {
    const c = await call('POST', '/api/tasks', { title: 'Comprar', dueDate: '2026-10-20' });
    expect(c.status).toBe(201);
    expect(c.body.isDemo).toBe(false);
    const done = await call('PATCH', `/api/tasks/${c.body.id}`, { status: 'completada' });
    expect(done.body.completedAt).toBeTruthy();
    const reopened = await call('PATCH', `/api/tasks/${c.body.id}`, { status: 'pendiente' });
    expect(reopened.body.completedAt).toBeNull();
    const list = await call('GET', '/api/tasks?from=2026-10-20&to=2026-10-20');
    expect(list.body).toHaveLength(1);
  });
  it('impide registrar una comida con una unidad incompatible', async () => {
    const f = await call('POST', '/api/foods', { name: 'Leche', basis: 'ml', kcalPer100: 46, proteinPer100: 3, carbsPer100: 5, fatPer100: 1.6 });
    const r = await call('POST', '/api/meals', { date: '2026-10-20', slot: 'desayuno', foodId: f.body.id, quantity: 1, unit: 'unidad' });
    expect(r.status).toBe(400);
    const ok = await call('POST', '/api/meals', { date: '2026-10-20', slot: 'desayuno', foodId: f.body.id, quantity: 250, unit: 'ml' });
    expect(ok.status).toBe(201);
  });
  it('un gasto debe ser negativo', async () => {
    const a = await call('POST', '/api/accounts', { name: 'Cuenta', type: 'corriente', currency: 'EUR', balance: 100, balanceDate: new Date().toISOString() });
    const r = await call('POST', '/api/transactions', { accountId: a.body.id, date: '2026-10-20', amount: 10, description: 'x', category: 'y', type: 'gasto' });
    expect(r.status).toBe(400);
  });
  it('el origen de los saldos lo fija el servidor', async () => {
    const a = await call('POST', '/api/accounts', { name: 'Cuenta', type: 'corriente', currency: 'EUR', balance: 100, balanceDate: new Date().toISOString(), balanceOrigin: 'synced' });
    expect(a.status).toBe(201);
    expect(a.body.balanceOrigin).toBe('manual');
  });
});

describe('datos de demostracion', () => {
  it('se cargan etiquetados como demo', async () => {
    seedDemo(ctx);
    const meta = await call('GET', '/api/meta');
    expect(meta.body.demoCounts.tasks).toBeGreaterThan(0);
    expect(Object.values(meta.body.realCounts as Record<string, number>).every((n) => n === 0)).toBe(true);
    const emails = await call('GET', '/api/emails');
    expect(emails.body.every((e: { isDemo: boolean }) => e.isDemo)).toBe(true);
  });

  it('borrarlos no afecta a los datos reales y conserva los alimentos usados', async () => {
    seedDemo(ctx);
    const foods = await call('GET', '/api/foods');
    const eggs = foods.body.find((f: { name: string }) => f.name === 'Huevo');
    const realMeal = await call('POST', '/api/meals', { date: '2026-10-20', slot: 'desayuno', foodId: eggs.id, quantity: 2, unit: 'unidad' });
    expect(realMeal.status).toBe(201);
    const realTask = await call('POST', '/api/tasks', { title: 'Real' });

    const del = await call('DELETE', '/api/demo');
    expect(del.status).toBe(200);
    const meta = await call('GET', '/api/meta');
    expect(Object.values(meta.body.demoCounts as Record<string, number>).every((n) => n === 0)).toBe(true);
    expect((await call('GET', `/api/tasks/${realTask.body.id}`)).status).toBe(200);
    expect((await call('GET', `/api/meals/${realMeal.body.id}`)).status).toBe(200);
    const egg = await call('GET', `/api/foods/${eggs.id}`);
    expect(egg.body.isDemo).toBe(false);
  });

  it('los movimientos en una cuenta demo heredan la marca demo', async () => {
    seedDemo(ctx);
    const accounts = await call('GET', '/api/accounts');
    const demoAcc = accounts.body[0];
    const t = await call('POST', '/api/transactions', { accountId: demoAcc.id, date: '2026-10-20', amount: -5, description: 'Cafe', category: 'Ocio', type: 'gasto' });
    expect(t.body.isDemo).toBe(true);
  });
});

describe('importacion CSV', () => {
  it('importa, informa errores y no duplica al reimportar', async () => {
    const a = await call('POST', '/api/accounts', { name: 'Real', type: 'corriente', currency: 'EUR', balance: 0, balanceDate: new Date().toISOString() });
    const csv = 'Fecha;Concepto;Importe\n01/10/2026;Nomina;2.000,00\n02/10/2026;Super;-45,10\n02/10/2026;Super;-45,10\nmal;X;1\n';
    const body = { accountId: a.body.id, csv, mapping: { date: 0, description: 1, amount: 2, category: null }, hasHeader: true, dateFormat: 'DD/MM/YYYY' };
    const preview = await call('POST', '/api/finance/import-csv?dryRun=true', body);
    expect(preview.body).toMatchObject({ imported: 0, valid: 3, duplicates: 0 });
    expect(preview.body.errors).toHaveLength(1);
    const first = await call('POST', '/api/finance/import-csv', body);
    expect(first.body.imported).toBe(3);
    const again = await call('POST', '/api/finance/import-csv', body);
    expect(again.body).toMatchObject({ imported: 0, duplicates: 3 });
    const txs = await call('GET', `/api/transactions?accountId=${a.body.id}`);
    expect(txs.body).toHaveLength(3);
    expect(txs.body.find((t: { amount: number }) => t.amount === 2000).type).toBe('ingreso');
  });
  it('no importa en cuentas de demostracion', async () => {
    seedDemo(ctx);
    const accounts = await call('GET', '/api/accounts');
    const r = await call('POST', '/api/finance/import-csv', { accountId: accounts.body[0].id, csv: 'a;b;c', mapping: { date: 0, description: 1, amount: 2, category: null }, hasHeader: false, dateFormat: 'YYYY-MM-DD' });
    expect(r.status).toBe(400);
  });
});

describe('cronometro', () => {
  it('solo hay un cronometro activo a la vez', async () => {
    await call('POST', '/api/time/timer/start', { category: 'trabajo' });
    await call('POST', '/api/time/timer/start', { category: 'ocio' });
    const all = await call('GET', '/api/timeEntries');
    expect(all.body.filter((e: { end: string | null }) => e.end === null)).toHaveLength(1);
    await call('POST', '/api/time/timer/stop');
    const after = await call('GET', '/api/timeEntries');
    expect(after.body.every((e: { end: string | null }) => e.end !== null)).toBe(true);
  });
});

describe('IA desactivada', () => {
  it('las funciones de IA responden 503 con un mensaje claro', async () => {
    const r = await call('POST', '/api/ai/meal-photo', { image: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/proveedor de IA/);
  });
  it('el asistente local propone registros sin guardarlos', async () => {
    seedDemo(ctx);
    const before = (await call('GET', '/api/meals?from=2030-01-01&to=2030-01-01')).body.length;
    const r = await call('POST', '/api/ai/nutrition-chat', { date: '2030-01-01', messages: [{ role: 'user', content: 'añade 150 g de pechuga de pollo en la comida' }] });
    expect(r.status).toBe(200);
    expect(r.body.engine).toBe('local');
    expect(r.body.proposal).toMatchObject({ quantity: 150, unit: 'g', slot: 'comida' });
    expect((await call('GET', '/api/meals?from=2030-01-01&to=2030-01-01')).body.length).toBe(before);
  });
});

describe('noticias RSS', () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Banco Central</title>
    <item><title>Decisión de política monetaria: tipos de interés sin cambios</title><link>https://example.org/a</link><pubDate>Mon, 19 Oct 2026 12:00:00 GMT</pubDate><description><![CDATA[<p>El consejo <b>mantiene</b> los tipos.</p>]]></description></item>
    <item><title>Enlace peligroso</title><link>javascript:alert(1)</link></item>
  </channel></rss>`;

  it('analiza RSS, limpia HTML y descarta enlaces no http', () => {
    const items = parseFeed(rss);
    expect(items[0]).toMatchObject({ sourceName: 'Banco Central', url: 'https://example.org/a', summary: 'El consejo mantiene los tipos.' });
    expect(items[1]!.url).toBeNull();
  });

  it('sincroniza sin duplicar y calcula la relevancia', async () => {
    ctx.config.newsFeeds = ['https://example.org/feed'];
    const fetcher = async () => parseFeed(rss);
    const r1 = await syncNews(ctx, fetcher);
    const r2 = await syncNews(ctx, fetcher);
    expect(r1.itemsAdded).toBe(2);
    expect(r2.itemsAdded).toBe(0);
    const news = await call('GET', '/api/news');
    const main = news.body.find((n: { url: string | null }) => n.url === 'https://example.org/a');
    expect(main.relevanceReasons).toContain('Tipos de interés');
    expect(main.isDemo).toBe(false);
  });
});

describe('peso corporal', () => {
  it('guarda un peso por día, lo filtra por fechas y rechaza valores absurdos', async () => {
    const a = await call('POST', '/api/bodyWeights', { date: '2026-11-20', kg: 80.4, note: null });
    expect(a.status).toBe(201);
    expect((await call('POST', '/api/bodyWeights', { date: '2026-11-21', kg: 80.1 })).status).toBe(201);
    expect((await call('POST', '/api/bodyWeights', { date: '2026-11-20', kg: 81 })).status).toBeGreaterThanOrEqual(400);
    expect((await call('POST', '/api/bodyWeights', { date: '2026-11-22', kg: 5 })).status).toBe(400);
    const r = await call('GET', '/api/bodyWeights?from=2026-11-21&to=2026-11-30');
    expect(r.body.map((w: { kg: number }) => w.kg)).toEqual([80.1]);
    const u = await call('PATCH', `/api/bodyWeights/${a.body.id}`, { kg: 80.2 });
    expect(u.status).toBe(200);
    expect(u.body.kg).toBe(80.2);
  });
});

describe('proyectos archivados', () => {
  it('sus tareas no salen en los listados salvo que se pidan, y al desarchivar vuelven', async () => {
    const p = await call('POST', '/api/projects', { name: 'Viejo', description: null, color: '#A18BFF', archived: false });
    const suelta = await call('POST', '/api/tasks', { title: 'Suelta', priority: 'media' });
    const t = await call('POST', '/api/tasks', { title: 'De Viejo', priority: 'alta', projectId: p.body.id });
    expect(suelta.status).toBe(201);
    expect(t.status).toBe(201);
    expect(suelta.status).toBe(201);
    expect(t.status).toBe(201);
    const titulos = async (q = '') => (await call('GET', `/api/tasks${q}`)).body.map((x: { title: string }) => x.title).sort();
    expect(await titulos()).toEqual(['De Viejo', 'Suelta']);
    await call('PATCH', `/api/projects/${p.body.id}`, { archived: true });
    expect(await titulos()).toEqual(['Suelta']);
    expect(await titulos('?archivados=true')).toEqual(['De Viejo', 'Suelta']);
    await call('PATCH', `/api/projects/${p.body.id}`, { archived: false });
    expect(await titulos()).toEqual(['De Viejo', 'Suelta']);
  });
});

describe('bloc de notas', () => {
  it('guarda notas con título propio, sueltas o de un proyecto, y las filtra por proyecto', async () => {
    const p = await call('POST', '/api/projects', { name: 'Web', description: null, color: '#A18BFF', archived: false });
    const suelta = await call('POST', '/api/notes', { title: 'Idea suelta', body: 'texto', projectId: null });
    expect(suelta.status).toBe(201);
    const deP = await call('POST', '/api/notes', { title: 'Del proyecto', body: '', projectId: p.body.id });
    expect(deP.status).toBe(201);
    expect((await call('POST', '/api/notes', { title: '', body: 'x', projectId: null })).status).toBe(400);
    expect((await call('POST', '/api/notes', { title: 'Huérfana', body: 'x', projectId: 'no-existe' })).status).toBe(400);
    expect((await call('GET', '/api/notes')).body).toHaveLength(2);
    expect((await call('GET', `/api/notes?projectId=${p.body.id}`)).body.map((n: { title: string }) => n.title)).toEqual(['Del proyecto']);
    expect((await call('GET', '/api/notes?projectId=null')).body.map((n: { title: string }) => n.title)).toEqual(['Idea suelta']);
    const u = await call('PATCH', `/api/notes/${suelta.body.id}`, { body: 'nuevo texto' });
    expect(u.status).toBe(200);
    expect(u.body.body).toBe('nuevo texto');
    expect(u.body.title).toBe('Idea suelta');
    expect((await call('DELETE', `/api/notes/${deP.body.id}`)).status).toBe(204);
  });
  it('rechaza textos demasiado largos y mover una nota a un proyecto que no existe', async () => {
    expect((await call('POST', '/api/notes', { title: 'x'.repeat(121), body: '', projectId: null })).status).toBe(400);
    expect((await call('POST', '/api/notes', { title: 'Larga', body: 'x'.repeat(20001), projectId: null })).status).toBe(400);
    const n = await call('POST', '/api/notes', { title: 'Nota', body: '', projectId: null });
    expect((await call('PATCH', `/api/notes/${n.body.id}`, { projectId: 'no-existe' })).status).toBe(400);
  });
  it('al borrar un proyecto sus notas pasan a sueltas', async () => {
    const p = await call('POST', '/api/projects', { name: 'Temporal', description: null, color: '#A18BFF', archived: false });
    const n = await call('POST', '/api/notes', { title: 'Nota', body: '', projectId: p.body.id });
    await call('DELETE', `/api/projects/${p.body.id}`);
    expect((await call('GET', `/api/notes/${n.body.id}`)).body.projectId).toBeNull();
  });
});

describe('gimnasio: ciclo rotativo y series planificadas', () => {
  const rutina = (name: string) => call('POST', '/api/routines', { name, weekdays: [], exercises: [] });
  it('sin ciclo guardado devuelve null', async () => {
    expect((await call('GET', '/api/gym/cycle')).body).toBeNull();
  });
  it('guarda y devuelve el ciclo', async () => {
    const a = (await rutina('Pecho')).body;
    const b = (await rutina('Espalda')).body;
    const cycle = { routineIds: [a.id, b.id], trainingWeekdays: [1, 2, 3, 5, 6], anchorDate: '2026-11-30' };
    expect((await call('PUT', '/api/gym/cycle', cycle)).status).toBe(200);
    expect((await call('GET', '/api/gym/cycle')).body).toEqual(cycle);
  });
  it('rechaza rutinas que no existen', async () => {
    const r = await call('PUT', '/api/gym/cycle', { routineIds: ['nope'], trainingWeekdays: [1], anchorDate: '2026-11-30' });
    expect(r.status).toBe(400);
  });
  it('rechaza fechas inexistentes y anclas en dia de descanso', async () => {
    const a = (await rutina('Pecho')).body;
    expect((await call('PUT', '/api/gym/cycle', { routineIds: [a.id], trainingWeekdays: [1], anchorDate: '2026-02-31' })).status).toBe(400);
    expect((await call('PUT', '/api/gym/cycle', { routineIds: [a.id], trainingWeekdays: [1], anchorDate: '2026-12-03' })).status).toBe(400);
  });
  it('quita del ciclo las rutinas borradas al leerlo', async () => {
    const a = (await rutina('Pecho')).body;
    const b = (await rutina('Espalda')).body;
    await call('PUT', '/api/gym/cycle', { routineIds: [a.id, b.id], trainingWeekdays: [1], anchorDate: '2026-11-30' });
    await call('DELETE', `/api/routines/${b.id}`);
    expect((await call('GET', '/api/gym/cycle')).body.routineIds).toEqual([a.id]);
  });
  it('una rutina guarda series de calentamiento, etiquetas y nota', async () => {
    const ex = (await call('POST', '/api/exercises', { name: 'Press banca', muscleGroup: null })).body;
    const plan = [
      { reps: 12, weight: null, warmup: true, label: null },
      { reps: 15, weight: 40, warmup: false, label: 'Arriba' },
    ];
    const r = await call('POST', '/api/routines', { name: 'Pecho', weekdays: [], exercises: [{ exerciseId: ex.id, sets: 2, reps: 12, weight: null, note: 'peso por lado', plan }] });
    expect(r.status).toBe(201);
    expect(r.body.exercises[0]).toMatchObject({ note: 'peso por lado', plan });
  });
});
