import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { dueAlerts, isFixedDate } from '../src/server/telegram/alerts';

// 12 nov 2026, 10:00 en Madrid.
const NOW = new Date('2026-11-12T09:00:00Z');
let ctx: AppContext;

const task = (over: Record<string, unknown>) =>
  ctx.repos.tasks.insert({ title: 'T', notes: null, dueDate: null, dueTime: null, priority: 'alta', status: 'pendiente', projectId: null, weight: 1, completedAt: null, ...over } as never);
const event = (title: string, start: string, allDay = false, id = title) =>
  ctx.repos.events.insert({ title, description: null, location: null, start, end: start, allDay, source: 'google', externalId: id, url: null });

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => NOW });
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
});

describe('avisos', () => {
  it('avisa de tareas importantes a 3 y 1 día, no de las de otro plazo ni de las no importantes', () => {
    task({ title: 'A', dueDate: '2026-11-15' });
    task({ title: 'B', dueDate: '2026-11-13' });
    task({ title: 'C', dueDate: '2026-11-14' });
    task({ title: 'D', dueDate: '2026-11-15', priority: 'media' });
    const texts = dueAlerts(ctx, NOW).map((a) => a.text);
    expect(texts).toHaveLength(2);
    expect(texts.join()).toContain('en 3 días');
    expect(texts.join()).toContain('mañana');
  });

  it('avisa de eventos en MAYÚSCULAS a 1 día y 60 min, y no de cursos', () => {
    event('REUNIÓN MENTOR', '2026-11-13T09:00:00Z');
    event('📘 Curso: AI Fluency', '2026-11-13T09:00:00Z');
    event('SESIÓN DJ', '2026-11-12T09:30:00Z');
    const texts = dueAlerts(ctx, NOW).map((a) => a.text);
    expect(texts.some((t) => t.includes('Mañana a las 10:00: REUNIÓN MENTOR'))).toBe(true);
    expect(texts.some((t) => t.includes('En 30 min') && t.includes('SESIÓN DJ'))).toBe(true);
    expect(texts.join()).not.toContain('Curso');
  });

  it('avisa de fechas fijas a 3 d, 1 d y el propio día', () => {
    event('Renovación seguro', '2026-11-15', true, 'a');
    event('Vencimiento ITV', '2026-11-13', true, 'b');
    event('Cumpleaños Ana', '2026-11-12', true, 'c');
    const texts = dueAlerts(ctx, NOW).map((a) => a.text);
    expect(texts.filter((t) => t.startsWith('📌'))).toHaveLength(3);
    expect(texts.join()).toContain('hoy');
  });

  it('avisa de las suscripciones solo 2 días antes', () => {
    event('Suscripción Spotify', '2026-11-14', true, 'dos');
    event('Suscripción Serato Pro', '2026-11-15', true, 'tres');
    event('Suscripción Claude Code', '2026-11-13', true, 'uno');
    const texts = dueAlerts(ctx, NOW).map((a) => a.text);
    expect(texts).toEqual(['📌 Suscripción Spotify en 2 días (sábado 14 nov)']);
  });

  it('no manda avisos por día antes de las 9:45 y las claves son estables', () => {
    task({ dueDate: '2026-11-13' });
    const early = new Date('2026-11-12T08:00:00Z'); // 09:00 Madrid
    expect(dueAlerts(ctx, early)).toHaveLength(0);
    expect(dueAlerts(ctx, NOW)[0]!.key).toBe(dueAlerts(ctx, new Date('2026-11-12T10:00:00Z'))[0]!.key);
  });

  it('reconoce palabras clave de fechas fijas', () => {
    expect(isFixedDate('Renovación seguro')).toBe(true);
    expect(isFixedDate('Reunión')).toBe(false);
  });
});
