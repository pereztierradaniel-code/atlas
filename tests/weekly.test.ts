import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { buildWeekReview, buildWeekTemplate } from '../src/server/weekly';

// Viernes 13 nov 2026, 17:00 en Madrid.
const FRI = new Date('2026-11-13T16:00:00Z');
let ctx: AppContext;

const task = (over: Record<string, unknown>) =>
  ctx.repos.tasks.insert({ title: 'T', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null, ...over } as never);

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => FRI });
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
});

describe('plantilla semanal', () => {
  it('reparte eventos y tareas por día y lista lo atrasado', () => {
    ctx.repos.events.insert({ title: 'REUNIÓN MENTOR', description: null, location: null, start: '2026-11-11T09:00:00Z', end: '2026-11-11T10:00:00Z', allDay: false, source: 'google', externalId: 'e', url: null });
    task({ title: 'Esta semana', dueDate: '2026-11-12', priority: 'alta' });
    task({ title: 'Vieja', dueDate: '2026-11-03' });
    const text = buildWeekTemplate(ctx, FRI);
    expect(text).toContain('# Semana del lunes 9 nov');
    expect(text).toContain('⭐ REUNIÓN MENTOR');
    expect(text).toContain('🔴 Esta semana');
    expect(text).toMatch(/Atrasado[\s\S]*Vieja \(era del 2026-11-03\)/);
    expect(text).toContain('(libre)');
  });
});

describe('repaso semanal', () => {
  it('compara el progreso con la semana anterior y prepara el lunes', () => {
    const p = ctx.repos.projects.insert({ name: 'Jarvis', description: null, color: '#fff', archived: false } as never);
    ctx.repos.tasks.insertAt({ title: 'Vieja hecha', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'completada', projectId: p.id, weight: 1, completedAt: '2026-11-05T10:00:00Z' } as never, '2026-11-01T00:00:00Z');
    ctx.repos.tasks.insertAt({ title: 'Hecha ahora', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'completada', projectId: p.id, weight: 1, completedAt: '2026-11-12T10:00:00Z' } as never, '2026-11-01T00:00:00Z');
    ctx.repos.tasks.insertAt({ title: 'Pendiente', notes: null, dueDate: '2026-11-16', dueTime: null, priority: 'alta', status: 'pendiente', projectId: p.id, weight: 2, completedAt: null } as never, '2026-11-01T00:00:00Z');
    const text = buildWeekReview(ctx, FRI);
    expect(text).toContain('✅ Completado (1)');
    expect(text).toContain('**Jarvis**: Hecha ahora');
    expect(text).toContain('Jarvis: 50 %');
    expect(text).toContain('🔴 Pendiente (lunes 16 nov)');
  });
});
