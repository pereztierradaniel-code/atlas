import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import type { AiProvider } from '../src/server/ai/provider';
import { colaCalendario, listEnvios, registrarCalendario, type CalendarWriter } from '../src/server/organizer';

const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
const D = '2026-12-07';

let ctx: AppContext;
let app: Hono;
let llamadas: { crear: string[]; borrar: string[] };
let falla = false;
const espia: CalendarWriter = {
  activo: true,
  crear: async (b) => {
    llamadas.crear.push(b.title);
    if (falla) throw new Error('Google no responde');
    return { externalId: `g-${llamadas.crear.length}` };
  },
  borrar: async (id) => void llamadas.borrar.push(id),
};

const req = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};

const montar = (ai: AiProvider | null) => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 5 } }));
  app = createApp(ctx, { ai, calendarWriter: espia });
  ctx.repos.tasks.insert({ title: 'Informe', priority: 'alta', status: 'pendiente', weight: 2, dueDate: D, dueTime: '13:00', notes: null, projectId: null, completedAt: null });
  ctx.repos.tasks.insert({ title: 'Ordenar fotos', priority: 'baja', status: 'pendiente', weight: 1, dueDate: null, dueTime: null, notes: null, projectId: null, completedAt: null });
  ctx.repos.tasks.insert({ title: 'Ya hecha', priority: 'alta', status: 'completada', weight: 1, dueDate: null, dueTime: null, notes: null, projectId: null, completedAt: null });
  ctx.repos.events.insert({ title: 'Dentista', start: '2026-12-07T10:00:00.000Z', end: '2026-12-07T11:00:00.000Z', allDay: false, source: 'internal', description: null, location: null, externalId: null, url: null });
};

beforeEach(() => {
  llamadas = { crear: [], borrar: [] };
  falla = false;
});

describe('organizador: API', () => {
  it('GET arma la entrada: tareas abiertas y eventos en hora local', async () => {
    montar(null);
    const r = await req('GET', `/api/organizer?date=${D}`);
    expect(r.status).toBe(200);
    expect(r.body.tareas.map((t: any) => t.title).sort()).toEqual(['Informe', 'Ordenar fotos']);
    expect(r.body.eventos[0]).toMatchObject({ title: 'Dentista', start: '11:00', end: '12:00' });
    expect(r.body.plan).toBeNull();
  });

  it('jornada de 10:00 a 18:00 con la comida de 14:00 a 16:00 libre', async () => {
    montar(null);
    const r = await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4, imprevistoMin: 0 });
    const bloques = r.body.plan.plan.despues as { id: string; start: string; end: string; fijo: boolean }[];
    expect(bloques.find((b) => b.id === 'comida')).toMatchObject({ start: '14:00', end: '16:00', fijo: true });
    for (const b of bloques.filter((x) => !x.fijo)) {
      expect(b.start >= '10:00' && b.end <= '18:00').toBe(true);
      expect(b.end <= '14:00' || b.start >= '16:00').toBe(true);
    }
  });

  it('no entran tareas de proyectos archivados ni de cursos', async () => {
    montar(null);
    for (const [name, archived] of [['Curso IA', false], ['Curso PO DAW', false], ['Viejo', true], ['Vivo', false]] as const) {
      const p = ctx.repos.projects.insert({ name, description: null, color: '#000000', archived });
      ctx.repos.tasks.insert({ title: `De ${name}`, priority: 'alta', status: 'pendiente', weight: 1, dueDate: D, dueTime: null, notes: null, projectId: p.id, completedAt: null });
    }
    const r = await req('GET', `/api/organizer?date=${D}`);
    expect(r.body.tareas.map((t: any) => t.title).sort()).toEqual(['De Vivo', 'Informe', 'Ordenar fotos']);
  });

  it('el corte a 30 respeta la prioridad, no la antigüedad', async () => {
    montar(null);
    const nueva = (title: string, priority: 'alta' | 'baja') => ctx.repos.tasks.insert({ title, priority, status: 'pendiente', weight: 1, dueDate: null, dueTime: null, notes: null, projectId: null, completedAt: null });
    for (let i = 0; i < 40; i++) nueva(`Relleno ${i}`, 'baja');
    nueva('Importante', 'alta');
    const r = await req('GET', `/api/organizer?date=${D}`);
    expect(r.body.tareas).toHaveLength(30);
    expect(r.body.tareas.map((t: any) => t.title)).toContain('Importante');
  });

  it('proponer no escribe nada en Calendar; aceptar sí, y deshacer lo borra', async () => {
    montar(null);
    const p = await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4, imprevistoMin: 30 });
    expect(p.status).toBe(200);
    expect(p.body.plan.status).toBe('propuesto');
    expect(p.body.plan.generadoPor).toBe('reglas');
    expect(p.body.plan.aviso).toMatch(/IA/);
    expect(llamadas.crear).toEqual([]); // cero llamadas antes de «Aceptar»
    await req('POST', '/api/organizer/propose', { date: D, energia: 2, animo: 3, imprevistoMin: 0 });
    expect(llamadas.crear).toEqual([]);

    const a = await req('POST', '/api/organizer/accept', { date: D });
    expect(a.body.plan.status).toBe('aceptado');
    expect(llamadas.crear.sort()).toEqual(['Informe', 'Ordenar fotos']);
    expect(a.body.envios.every((e: any) => e.status === 'enviado')).toBe(true);

    // Con un plan aceptado no se puede proponer otro.
    expect((await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 })).status).toBe(409);

    const u = await req('POST', '/api/organizer/undo', { date: D });
    expect(u.body.plan.status).toBe('propuesto');
    expect(llamadas.borrar.sort()).toEqual(['g-1', 'g-2']);
    expect(u.body.envios).toEqual([]);
  });

  it('si Calendar falla, queda aceptado sin enviar y se puede reintentar', async () => {
    montar(null);
    await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    falla = true;
    const a = await req('POST', '/api/organizer/accept', { date: D });
    expect(a.body.plan.status).toBe('aceptado');
    expect(a.body.envios.every((e: any) => e.status === 'error' && /Google/.test(e.lastError))).toBe(true);
    falla = false;
    const r = await req('POST', '/api/organizer/retry', { date: D });
    expect(r.body.envios.every((e: any) => e.status === 'enviado' && e.attempts === 2)).toBe(true);
  });

  it('«Aceptar» y «Reintentar» a la vez no crean eventos duplicados', async () => {
    montar(null);
    await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    await Promise.all([req('POST', '/api/organizer/accept', { date: D }), req('POST', '/api/organizer/retry', { date: D }), req('POST', '/api/organizer/accept', { date: D })]);
    expect(llamadas.crear.sort()).toEqual(['Informe', 'Ordenar fotos']);
    expect((ctx.db.prepare('SELECT COUNT(*) AS n FROM calendar_outbox').get() as { n: number }).n).toBe(2);
  });

  it('el plan aceptado marca la daily «plan»', async () => {
    montar(null);
    await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    await req('POST', '/api/organizer/accept', { date: D });
    const plans = ctx.db.prepare("SELECT date FROM day_plans WHERE status = 'aceptado'").all() as { date: string }[];
    expect(plans.map((p) => p.date)).toEqual([D]);
  });

  it('usa el plan de la IA si cumple las reglas', async () => {
    let id = '';
    const ia: AiProvider = {
      name: 'falsa',
      complete: async (r) => {
        const e = JSON.parse(r.messages[0]!.content);
        id = e.tareas.find((t: any) => t.title === 'Informe').id;
        const otra = e.tareas.find((t: any) => t.title !== 'Informe').id;
        return JSON.stringify({ bloques: [{ taskId: id, start: '10:00', end: '11:00' }, { taskId: otra, start: '12:00', end: '12:30' }], aplazadas: [], porQue: ['Primero lo que vence.'] });
      },
    };
    montar(ia);
    const p = await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    expect(p.body.plan.generadoPor).toBe('ia');
    expect(p.body.plan.aviso).toBeNull();
    expect(p.body.plan.plan.porQue).toEqual(['Primero lo que vence.']);
    expect(llamadas.crear).toEqual([]);
  });

  it('si la IA rompe una regla (pisa el evento fijo), se avisa y se usa el plan por reglas', async () => {
    const ia: AiProvider = {
      name: 'falsa',
      complete: async (r) => {
        const e = JSON.parse(r.messages[0]!.content);
        return JSON.stringify({ bloques: e.tareas.map((t: any, i: number) => ({ taskId: t.id, start: i ? '13:00' : '11:00', end: i ? '13:30' : '12:00' })), aplazadas: [], porQue: ['x'] });
      },
    };
    montar(ia);
    const p = await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    expect(p.body.plan.generadoPor).toBe('reglas');
    expect(p.body.plan.aviso).toMatch(/rompía reglas.*choca/);
  });

  it('mover a mano: se valida en el servidor y dice con qué choca', async () => {
    montar(null);
    const p = await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    const bloques = p.body.plan.plan.despues.filter((b: any) => !b.fijo).map((b: any) => ({ taskId: b.taskId, start: b.start, end: b.end }));
    const informe = bloques.find((b: any) => p.body.plan.plan.despues.find((x: any) => x.taskId === b.taskId).title === 'Informe');
    informe.start = '11:00';
    informe.end = '12:00';
    const mal = await req('PUT', '/api/organizer/plan', { date: D, bloques, aplazadas: [] });
    expect(mal.status).toBe(422);
    expect(mal.body.error).toMatch(/choca con «Dentista»/);
    bloques.find((b: any) => b !== informe).start = '16:00';
    bloques.find((b: any) => b !== informe).end = '16:30';
    informe.start = '12:00';
    informe.end = '13:00';
    const bien = await req('PUT', '/api/organizer/plan', { date: D, bloques, aplazadas: [] });
    expect(bien.status).toBe(200);
    expect(bien.body.plan.plan.despues.find((b: any) => b.title === 'Informe').start).toBe('12:00');
    expect(llamadas.crear).toEqual([]);
  });

  it('vista semanal: 7 días, con el plan o con los eventos', async () => {
    montar(null);
    await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    const w = await req('GET', `/api/organizer/week?from=${D}`);
    expect(w.body.days).toHaveLength(7);
    expect(w.body.days[0].status).toBe('propuesto');
    expect(w.body.days[1]).toMatchObject({ status: null, bloques: [] });
  });
});

describe('organizador: cola para Claude (Calendar por el conector)', () => {
  const montarCola = () => {
    ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 5 } }));
    app = createApp(ctx, { ai: null }); // sin calendarWriter: la escritura la hace Claude con la cola
    ctx.repos.tasks.insert({ title: 'Informe', priority: 'alta', status: 'pendiente', weight: 2, dueDate: D, dueTime: null, notes: null, projectId: null, completedAt: null });
    ctx.repos.tasks.insert({ title: 'Ordenar fotos', priority: 'baja', status: 'pendiente', weight: 1, dueDate: null, dueTime: null, notes: null, projectId: null, completedAt: null });
  };
  const aceptarDia = async () => {
    await req('POST', '/api/organizer/propose', { date: D, energia: 4, animo: 4 });
    return req('POST', '/api/organizer/accept', { date: D });
  };

  it('al aceptar, los bloques quedan pendientes para Claude (sin error)', async () => {
    montarCola();
    const a = await aceptarDia();
    expect(a.body.escrituraDiferida).toBe(true);
    expect(a.body.envios.map((e: any) => e.status)).toEqual(['pendiente', 'pendiente']);
    const c = colaCalendario(ctx);
    expect(c.crear.map((x) => x.title).sort()).toEqual(['Informe', 'Ordenar fotos']);
    expect(c.crear[0]!.startIso).toMatch(/^2026-12-07T\d{2}:\d{2}:00\.000Z$/);
    expect(c.borrar).toEqual([]);
  });

  it('Claude informa de lo creado: queda enviado y sale de la cola', async () => {
    montarCola();
    await aceptarDia();
    const c = colaCalendario(ctx);
    registrarCalendario(ctx, { creados: c.crear.map((x, i) => ({ id: x.id, externalId: `ev${i}` })), fallos: [], borrados: [] });
    expect(listEnvios(ctx, D).every((e) => e.status === 'enviado')).toBe(true);
    expect(colaCalendario(ctx).crear).toEqual([]);
  });

  it('un fallo queda como error con el motivo y se reintenta en la siguiente pasada', async () => {
    montarCola();
    await aceptarDia();
    const [x] = colaCalendario(ctx).crear;
    registrarCalendario(ctx, { creados: [], fallos: [{ id: x!.id, error: 'Cuota de Google' }], borrados: [] });
    expect(listEnvios(ctx, D).find((e) => e.id === x!.id)).toMatchObject({ status: 'error', lastError: 'Cuota de Google', attempts: 1 });
    expect(colaCalendario(ctx).crear.map((y) => y.id)).toContain(x!.id);
  });

  it('deshacer lo enviado deja el borrado en la cola; Claude lo confirma', async () => {
    montarCola();
    await aceptarDia();
    const c = colaCalendario(ctx);
    registrarCalendario(ctx, { creados: c.crear.map((x, i) => ({ id: x.id, externalId: `ev${i}` })), fallos: [], borrados: [] });
    const u = await req('POST', '/api/organizer/undo', { date: D });
    expect(u.body.plan.status).toBe('propuesto');
    const b = colaCalendario(ctx).borrar;
    expect(b.map((x) => x.externalId).sort()).toEqual(['ev0', 'ev1']);
    registrarCalendario(ctx, { creados: [], fallos: [], borrados: b.map((x) => x.id) });
    expect(colaCalendario(ctx).borrar).toEqual([]);
  });

  it('si se deshace mientras Claude lo creaba, el evento creado pasa a borrarse', async () => {
    montarCola();
    await aceptarDia();
    const c = colaCalendario(ctx);
    await req('POST', '/api/organizer/undo', { date: D });
    registrarCalendario(ctx, { creados: c.crear.map((x, i) => ({ id: x.id, externalId: `tarde${i}` })), fallos: [], borrados: [] });
    expect(colaCalendario(ctx).borrar.map((x) => x.externalId).sort()).toEqual(['tarde0', 'tarde1']);
    expect(listEnvios(ctx, D)).toEqual([]);
  });

  it('tras 5 intentos fallidos deja de reintentarlo', async () => {
    montarCola();
    await aceptarDia();
    const [x] = colaCalendario(ctx).crear;
    for (let i = 0; i < 5; i++) registrarCalendario(ctx, { creados: [], fallos: [{ id: x!.id, error: 'no' }], borrados: [] });
    expect(colaCalendario(ctx).crear.map((y) => y.id)).not.toContain(x!.id);
  });
});
