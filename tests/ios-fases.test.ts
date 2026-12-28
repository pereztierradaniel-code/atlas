// iPhone, fases 2 a 5: daily, sueño, comida con foto, saldo y gimnasio desde /ios.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import type { AiProvider } from '../src/server/ai/provider';
import { balanceSummary } from '../src/shared/logic/finance';
import { todayIn, addDays } from '../src/shared/time';

const TZ = 'Europe/Madrid';
let ctx: AppContext;
let app: Hono;
let token: string;
let llamadasIa = 0;
const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
const bearer = () => ({ 'content-type': 'application/json', host: '127.0.0.1:4310', authorization: `Bearer ${token}` });
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = H) {
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}
const item = (tipo: string, datos: unknown, creadoEn = new Date().toISOString()) => ({ id: randomUUID(), tipo, creadoEn, datos });
const enviar = async (...items: unknown[]) => (await call('POST', '/ios/enviar', { items }, bearer())).body.resultados as { estado: string; error?: string }[];
const ESTIMACION = { items: [{ name: 'Arroz', grams: 200, kcalPer100: 130, proteinPer100: 2.7, carbsPer100: 28, fatPer100: 0.3 }] };
const iaFalsa: AiProvider = { name: 'falsa', complete: async () => (llamadasIa++, JSON.stringify(ESTIMACION)) };
const JPEG = 'data:image/jpeg;base64,' + Buffer.from('jpeg-falso').toString('base64');

function montar(ai: AiProvider | null) {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 100 } }));
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: TZ });
  app = createApp(ctx, { ai });
}

beforeEach(async () => {
  llamadasIa = 0;
  montar(null);
  token = (await call('POST', '/api/ios/token')).body.token;
});

describe('fase 2 · daily y sueño', () => {
  it('un daily marcado desde el iPhone se ve en la web y se puede desmarcar', async () => {
    const tarea = (await call('GET', '/api/daily')).body.tasks.find((t: { autoRule: unknown }) => !t.autoRule);
    const hoy = todayIn(TZ);
    expect((await enviar(item('daily', { taskId: tarea.id, fecha: hoy, hecho: true })))[0]!.estado).toBe('ok');
    const dia = (await call('GET', '/api/daily')).body.days.find((d: { date: string }) => d.date === hoy);
    expect(dia.checks[tarea.id].done).toBe(true);
    expect((await enviar(item('daily', { taskId: tarea.id, fecha: hoy, hecho: false })))[0]!.estado).toBe('ok');
    const r = await enviar(item('daily', { taskId: 'no-existe', fecha: hoy, hecho: true }), item('daily', { taskId: tarea.id, fecha: addDays(hoy, -20), hecho: true }));
    expect(r.map((x) => x.estado)).toEqual(['rechazado', 'rechazado']);
  });

  it('el sueño se apunta con la fecha de levantarse y nunca pisa uno existente', async () => {
    const fin = new Date(Date.now() - 3600_000);
    const ini = new Date(fin.getTime() - 7.5 * 3600_000);
    const r = await enviar(item('sueno', { acostarse: ini.toISOString(), levantarse: fin.toISOString() }));
    expect(r[0]!.estado).toBe('ok');
    expect(ctx.repos.sleep.list()).toMatchObject([{ origin: 'manual', note: 'iPhone' }]);
    const otra = await enviar(item('sueno', { acostarse: ini.toISOString(), levantarse: fin.toISOString() }));
    expect(otra[0]).toMatchObject({ estado: 'rechazado' });
    expect(otra[0]!.error).toContain('edítalo en el PC');
    const corta = await enviar(item('sueno', { acostarse: new Date(fin.getTime() - 30 * 60000).toISOString(), levantarse: fin.toISOString() }));
    const larga = await enviar(item('sueno', { acostarse: new Date(fin.getTime() - 17 * 3600_000).toISOString(), levantarse: fin.toISOString() }));
    expect([corta[0]!.estado, larga[0]!.estado]).toEqual(['rechazado', 'rechazado']);
    expect(ctx.repos.sleep.list()).toHaveLength(1);
  });

  it('el resumen trae daily y sueño', async () => {
    const r = (await call('GET', '/ios/resumen', undefined, bearer())).body;
    expect(Array.isArray(r.daily)).toBe(true);
    expect(r.daily[0]).toHaveProperty('titulo');
    expect(r).toHaveProperty('sueno', null);
  });
});

describe('fase 3 · comida con foto', () => {
  it('sin IA, /ios/foto da 503', async () => {
    expect((await call('POST', '/ios/foto', { imagen: JPEG }, bearer())).status).toBe(503);
  });

  it('con IA devuelve la estimación y no guarda nada', async () => {
    montar(iaFalsa);
    token = (await call('POST', '/api/ios/token')).body.token;
    const antes = [ctx.repos.foods.list().length, ctx.repos.meals.list().length];
    const r = await call('POST', '/ios/foto', { imagen: JPEG }, bearer());
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual(ESTIMACION.items);
    expect([ctx.repos.foods.list().length, ctx.repos.meals.list().length]).toEqual(antes);
  });

  it('la séptima foto en 10 minutos da 429; una imagen de más de 3 MB da 413; formato raro 400', async () => {
    montar(iaFalsa);
    token = (await call('POST', '/api/ios/token')).body.token;
    for (let i = 0; i < 6; i++) expect((await call('POST', '/ios/foto', { imagen: JPEG }, bearer())).status).toBe(200);
    expect((await call('POST', '/ios/foto', { imagen: JPEG }, bearer())).status).toBe(429);
    expect(llamadasIa).toBe(6);
    expect((await call('POST', '/ios/foto', JSON.stringify({ imagen: 'data:image/jpeg;base64,' + 'A'.repeat(3_300_000) }), bearer())).status).toBe(413);
    expect((await call('POST', '/ios/foto', { imagen: 'data:image/png;base64,AAAA' }, bearer())).status).toBe(400);
  });

  it('registrar la comida crea alimentos y comidas de estimación una sola vez', async () => {
    const it = item('comida', { franja: 'comida', items: ESTIMACION.items });
    expect((await enviar(it))[0]!.estado).toBe('ok');
    expect((await enviar(it))[0]!.estado).toBe('duplicado');
    expect(ctx.repos.foods.list().filter((f) => f.source === 'estimate')).toHaveLength(1);
    expect(ctx.repos.meals.list()).toMatchObject([{ slot: 'comida', quantity: 200, origin: 'estimate', note: 'Foto desde iPhone' }]);
    const r = (await call('GET', '/ios/resumen', undefined, bearer())).body;
    expect(r.calorias.kcal).toBe(260);
    expect((await enviar(item('comida', { franja: 'comida', items: [] })))[0]!.estado).toBe('rechazado');
  });

  it('comida rápida (frecuente) y comida nueva se registran una vez; el resumen trae los frecuentes', async () => {
    const huevo = ctx.repos.foods.insert({ isDemo: false, name: 'Huevo', basis: 'g', kcalPer100: 150, proteinPer100: 12, carbsPer100: 1, fatPer100: 10, unitSize: 60, unitName: 'huevo', favorite: true, source: 'manual' });
    const r = (await call('GET', '/ios/resumen', undefined, bearer())).body;
    expect(r.frecuentes[0]).toMatchObject({ id: huevo.id, nombre: 'Huevo', cantidad: 1, unidad: 'unidad' });
    const rapida = item('comida_rapida', { foodId: huevo.id, cantidad: 2, unidad: 'unidad', franja: 'desayuno' });
    expect((await enviar(rapida))[0]!.estado).toBe('ok');
    expect((await enviar(rapida))[0]!.estado).toBe('duplicado');
    expect((await enviar(item('comida_rapida', { foodId: 'no', cantidad: 2, unidad: 'g', franja: 'desayuno' })))[0]!.estado).toBe('rechazado');
    const nueva = item('comida_nueva', { nombre: 'Lentejas', base: 'g', cantidad: 300, kcalPer100: 116, proteinPer100: 9, carbsPer100: 20, fatPer100: 0.4, franja: 'cena' });
    expect((await enviar(nueva))[0]!.estado).toBe('ok');
    expect(ctx.repos.meals.list()).toHaveLength(2);
    expect(ctx.repos.foods.list().find((f) => f.name === 'Lentejas')).toMatchObject({ source: 'manual' });
    expect((await call('GET', '/ios/resumen', undefined, bearer())).body.calorias.kcal).toBe(180 + 348);
    expect((await enviar(item('comida_nueva', { nombre: 'x', base: 'g', cantidad: 1, kcalPer100: 2000, proteinPer100: 0, carbsPer100: 0, fatPer100: 0, franja: 'cena' })))[0]!.estado).toBe('rechazado');
  });

  it('sin permiso de comida, 403', async () => {
    await call('PUT', '/api/ios/token/permisos', { permisos: { comida: false } });
    expect((await call('POST', '/ios/foto', { imagen: JPEG }, bearer())).status).toBe(403);
  });
});

describe('fase 4 · saldo', () => {
  it('sin permiso da 403; con permiso cuadra con el total de la web', async () => {
    ctx.repos.accounts.insert({ isDemo: false, name: 'BBVA', institution: null, type: 'corriente', currency: 'EUR', balance: 1500.5, balanceDate: '2026-12-01T00:00:00.000Z', balanceOrigin: 'manual', includeInTotal: true, mirrorOfAccountId: null });
    const r = await call('GET', '/ios/saldo', undefined, bearer());
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(balanceSummary(ctx.repos.accounts.list().filter((a) => !a.isDemo), ctx.settings().currency).total);
    expect(r.body.cuentas[0]).toMatchObject({ nombre: 'BBVA', saldo: 1500.5 });
    await call('PUT', '/api/ios/token/permisos', { permisos: { saldo: false } });
    expect((await call('GET', '/ios/saldo', undefined, bearer())).status).toBe(403);
  });

  it('el resumen trae solo la forma de la línea del saldo (0 a 1), sin cifras', async () => {
    const a = ctx.repos.accounts.insert({ isDemo: false, name: 'BBVA', institution: null, type: 'corriente', currency: 'EUR', balance: 987.65, balanceDate: '2026-12-01T00:00:00.000Z', balanceOrigin: 'manual', includeInTotal: true, mirrorOfAccountId: null });
    const hoy = todayIn(TZ);
    ctx.repos.transactions.insert({ isDemo: false, accountId: a.id, date: addDays(hoy, -5), amount: -300, description: 'x', category: 'x', type: 'gasto', status: 'confirmada', transferGroupId: null, origin: 'manual', externalId: null });
    const r = await call('GET', '/ios/resumen', undefined, bearer());
    const t = r.body.saldoTendencia;
    expect(t.puntos).toHaveLength(30);
    expect(t.puntos.every((v: number) => v >= 0 && v <= 1)).toBe(true);
    expect(t.sube).toBe(false);
    expect(JSON.stringify(r.body)).not.toMatch(/987[.,]65/);
    await call('PUT', '/api/ios/token/permisos', { permisos: { saldo: false } });
    expect((await call('GET', '/ios/resumen', undefined, bearer())).body.saldoTendencia).toBeUndefined();
  });

  it('el saldo tiene su propio límite de 10 por minuto', async () => {
    for (let i = 0; i < 10; i++) expect((await call('GET', '/ios/saldo', undefined, bearer())).status).toBe(200);
    expect((await call('GET', '/ios/saldo', undefined, bearer())).status).toBe(429);
  });
});

describe('fase 5 · gimnasio', () => {
  let rutinaId: string;
  let ej: string;
  beforeEach(() => {
    ej = ctx.repos.exercises.insert({ name: 'Sentadilla', muscleGroup: 'Pierna' }).id;
    rutinaId = ctx.repos.routines.insert({ name: 'Pierna', weekdays: [1, 2, 3, 4, 5, 6, 7], exercises: [{ exerciseId: ej, sets: 3, reps: 8, weight: 60 }] }).id;
  });

  it('el resumen da la rutina de hoy con su plan', async () => {
    const g = (await call('GET', '/ios/resumen', undefined, bearer())).body.gimnasio;
    expect(g).toMatchObject({ rutinaId, nombre: 'Pierna', sesionId: null, ejercicios: [{ exerciseId: ej, nombre: 'Sentadilla', hechas: [] }] });
    expect(g.ejercicios[0].plan).toHaveLength(3);
  });

  it('una serie crea la sesión si no existe; repetirla se rechaza; terminar la completa', async () => {
    expect((await enviar(item('serie', { rutinaId, exerciseId: ej, n: 1, reps: 8, peso: 60 })))[0]!.estado).toBe('ok');
    expect(ctx.repos.sessions.list()).toMatchObject([{ routineId: rutinaId, title: 'Pierna', status: 'en_curso' }]);
    expect((await enviar(item('serie', { rutinaId, exerciseId: ej, n: 1, reps: 10, peso: 60 })))[0]!.estado).toBe('rechazado');
    expect((await enviar(item('serie', { rutinaId, exerciseId: ej, n: 2, reps: 8, peso: 62.5 })))[0]!.estado).toBe('ok');
    expect(ctx.repos.sets.list()).toHaveLength(2);
    expect((await enviar(item('serie', { rutinaId, exerciseId: 'otro', n: 1, reps: 8, peso: 60 })))[0]!.estado).toBe('rechazado');
    expect((await enviar(item('fin_entreno', { rutinaId })))[0]!.estado).toBe('ok');
    expect(ctx.repos.sessions.list()[0]!.status).toBe('completada');
    const g = (await call('GET', '/ios/resumen', undefined, bearer())).body.gimnasio;
    expect(g.terminado).toBe(true);
    expect(g.ejercicios[0].hechas).toHaveLength(2);
  });

  it('sin permiso de gimnasio no hay rutina en el resumen y las series se rechazan', async () => {
    await call('PUT', '/api/ios/token/permisos', { permisos: { gimnasio: false } });
    expect((await call('GET', '/ios/resumen', undefined, bearer())).body.gimnasio).toBeUndefined();
    expect((await enviar(item('serie', { rutinaId, exerciseId: ej, n: 1, reps: 8, peso: 60 })))[0]!.estado).toBe('rechazado');
  });
});
