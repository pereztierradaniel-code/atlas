import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { buildAtlasSnapshot, removeAgent, reportAgent } from '../src/server/atlas';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';

// 12 nov 2026, 09:45 en Madrid (CET = UTC+1).
const NOW = new Date('2026-11-12T08:45:00Z');
let ctx: AppContext;

const task = (over: Record<string, unknown>) =>
  ctx.repos.tasks.insert({ title: 'T', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null, ...over } as never);
const event = (over: Record<string, unknown>) =>
  ctx.repos.events.insert({ title: 'E', description: null, location: null, start: '2026-11-12T10:00:00Z', end: '2026-11-12T11:00:00Z', allDay: false, source: 'google', externalId: String(Math.random()), url: null, ...over } as never);

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => NOW });
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
});

describe('datos de Atlas', () => {
  it('lista las 3 tareas abiertas más próximas (atrasadas primero), cuenta hechas y calcula la siguiente', () => {
    task({ title: 'Vieja', dueDate: '2026-11-09' });
    task({ title: 'Mandar CV', dueDate: '2026-11-12', dueTime: '10:15' });
    task({ title: 'Hecha', dueDate: '2026-11-12', status: 'completada', completedAt: '2026-11-12T07:00:00Z' });
    task({ title: 'Cancelada', dueDate: '2026-11-12', status: 'cancelada' });
    task({ title: 'Mañana', dueDate: '2026-11-13' });
    task({ title: 'Lejana', dueDate: '2026-11-30', priority: 'alta' });
    task({ title: 'Sin fecha', priority: 'alta' });
    event({ title: 'REUNIÓN MENTOR' });

    const s = buildAtlasSnapshot(ctx, NOW);
    expect(s.today).toBe('2026-11-12');
    expect(s.tasks.map((t) => t.title)).toEqual(['Mandar CV', 'Mañana', 'Lejana']);
    expect(s.tasks[0]).toMatchObject({ late: false, done: false, date: '2026-11-12' });
    expect(s.stats).toEqual({ done: 1, total: 2, next: '10:15 Mandar CV' });
    expect(s.events).toEqual([expect.objectContaining({ title: 'REUNIÓN MENTOR', time: '11:00' })]);
    expect(s.agents).toEqual([]);
  });

  it('si faltan tareas con fecha, completa hasta 3 con las de más prioridad sin fecha', () => {
    task({ title: 'Con fecha', dueDate: '2026-11-20', priority: 'baja' });
    task({ title: 'Baja sin fecha', priority: 'baja' });
    task({ title: 'Alta sin fecha', priority: 'alta' });
    task({ title: 'Media sin fecha' });
    task({ title: 'Hecha sin fecha', priority: 'alta', status: 'completada', completedAt: '2026-11-10T10:00:00Z' });
    const s = buildAtlasSnapshot(ctx, NOW);
    expect(s.tasks.map((t) => t.title)).toEqual(['Con fecha', 'Alta sin fecha', 'Media sin fecha']);
    expect(s.tasks[1]).toMatchObject({ date: null, late: false });
  });

  it('las tareas en progreso salen siempre primero, tengan la fecha que tengan', () => {
    task({ title: 'Hoy', dueDate: '2026-11-12', priority: 'alta' });
    task({ title: 'En marcha sin fecha', status: 'en_progreso', priority: 'baja' });
    task({ title: 'En marcha atrasada', status: 'en_progreso', dueDate: '2026-11-01' });
    task({ title: 'Mañana', dueDate: '2026-11-13' });
    const s = buildAtlasSnapshot(ctx, NOW);
    expect(s.tasks.map((t) => t.title)).toEqual(['En marcha atrasada', 'En marcha sin fecha', 'Hoy']);
  });

  it('el siguiente puede ser un evento y se ignoran los datos demo', () => {
    event({ title: 'Dentista', start: '2026-11-12T09:00:00Z', end: '2026-11-12T09:30:00Z' });
    ctx.db.prepare('UPDATE tasks SET is_demo = 1').run();
    task({ title: 'Demo', dueDate: '2026-11-12' });
    ctx.db.prepare("UPDATE tasks SET is_demo = 1 WHERE title = 'Demo'").run();
    const s = buildAtlasSnapshot(ctx, NOW);
    expect(s.tasks).toEqual([]);
    expect(s.stats.next).toBe('10:00 Dentista');
  });

  it('proyectos con su progreso ponderado, sin archivados', () => {
    const a = ctx.repos.projects.insert({ name: 'Atlas', description: null, color: '#38bdf8', archived: false } as never);
    const b = ctx.repos.projects.insert({ name: 'Viejo', description: null, color: '#fff', archived: true } as never);
    task({ projectId: a.id, status: 'completada', completedAt: '2026-11-10T10:00:00Z' });
    task({ projectId: a.id });
    task({ projectId: b.id });
    const s = buildAtlasSnapshot(ctx, NOW);
    expect(s.projects).toEqual([{ id: a.id, name: 'Atlas', color: '#38bdf8', pct: 50 }]);
  });
});

describe('agentes de Atlas', () => {
  it('solo salen los agentes realmente reportados y recientes', () => {
    expect(buildAtlasSnapshot(ctx, NOW).agents).toEqual([]);
    reportAgent(ctx, { id: 'codex-1', name: 'Codex', task: 'Revisando los cambios' }, NOW);
    reportAgent(ctx, { id: 'plan', name: 'Planificador', task: 'Ordenando la semana' }, new Date(NOW.getTime() - 10 * 60_000));
    expect(buildAtlasSnapshot(ctx, NOW).agents).toEqual([{ id: 'codex-1', name: 'Codex', task: 'Revisando los cambios' }]);
  });
  it('actualizar la tarea no duplica y quitar lo elimina', () => {
    reportAgent(ctx, { id: 'a', name: 'Claude', task: 'Uno' }, NOW);
    reportAgent(ctx, { id: 'a', name: 'Claude', task: 'Dos' }, NOW);
    expect(buildAtlasSnapshot(ctx, NOW).agents).toEqual([{ id: 'a', name: 'Claude', task: 'Dos' }]);
    removeAgent(ctx, 'a');
    expect(buildAtlasSnapshot(ctx, NOW).agents).toEqual([]);
  });
});

describe('rutas de Atlas', () => {
  it('GET /api/atlas/today devuelve la foto', async () => {
    task({ title: 'Hoy', dueDate: '2026-11-12' });
    const res = await createApp(ctx).request('/api/atlas/today', { headers: { host: 'localhost:4310' } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tasks: { title: string }[] };
    expect(body.tasks.map((t) => t.title)).toEqual(['Hoy']);
  });

  it('GET /api/atlas/stream envía una foto al conectar como evento SSE', async () => {
    task({ title: 'Hoy', dueDate: '2026-11-12' });
    const ac = new AbortController();
    const res = await createApp(ctx).request('/api/atlas/stream', { signal: ac.signal, headers: { host: 'localhost:4310' } });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    expect(text).toContain('event: snapshot');
    expect(text).toContain('"title":"Hoy"');
    ac.abort();
    await reader.cancel().catch(() => undefined);
  });
});

describe('fallos activos (cerebro en rojo)', () => {
  const floor = (numero: number, workers: { id: string; nombre: string; estado: string }[], chatStatus = 'idle') => ({
    id: `p${numero}`, numero, nombre: `Planta ${numero}`, enObras: false, mode: 'manual',
    chat: { status: chatStatus, messages: [], pending: [] },
    actividad: { workers: workers.map((w) => ({ ...w, actividad: 'x', alerta: false })) },
  });
  const office = (floors: unknown[]) => ({ state: () => ({ floors }) }) as never;
  const terms = (s: { id: string; nombre: string; estado: string }[]) => ({ state: () => ({ sesiones: s }) }) as never;

  it('sin errores la lista va vacía', () => {
    const s = buildAtlasSnapshot(ctx, NOW, office([floor(1, [{ id: 'a', nombre: 'Ana', estado: 'trabajando' }])]), terms([{ id: 't1', nombre: 'Web', estado: 'activa' }]));
    expect(s.fallos).toEqual([]);
  });

  it('cuenta trabajadores en error, pisos con el chat en error y terminales fallidas (no las perdidas)', () => {
    const s = buildAtlasSnapshot(
      ctx,
      NOW,
      office([floor(1, [{ id: 'a', nombre: 'Ana', estado: 'error' }]), floor(2, [], 'error')]),
      terms([
        { id: 't1', nombre: 'Web', estado: 'fallida' },
        { id: 't2', nombre: 'Api', estado: 'perdida' },
      ]),
    );
    expect(s.fallos.map((f) => f.id)).toEqual(['oficina:p1:a', 'oficina:p2', 'terminal:t1']);
    expect(s.fallos[0]!.texto).toContain('Ana');
    expect(s.fallos[2]!.texto).toContain('Web');
  });

  it('sin oficina ni terminales no hay fallos', () => {
    expect(buildAtlasSnapshot(ctx, NOW).fallos).toEqual([]);
  });
});
