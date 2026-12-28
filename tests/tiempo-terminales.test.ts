import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { apuntarTrabajo, crearGestorTerminales, medidorDeTrabajo } from '../src/server/terminales/tiempo';

const T = Date.parse('2026-12-10T10:00:00.000Z');
const tarea = { id: 't1', projectId: null };
const nuevo = () => {
  const { repos } = createContext(loadConfig({ databasePath: ':memory:' }));
  repos.tasks.insert({ id: 't1', title: 't', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null } as never);
  return repos.timeEntries;
};
const minutos = (r: ReturnType<typeof nuevo>) => r.list().map((e) => Math.round((Date.parse(e.end!) - Date.parse(e.start)) / 60_000)).sort();

describe('tiempo medido en terminales', () => {
  it('alarga el mismo tramo mientras sigue trabajando y abre otro tras una pausa', () => {
    const r = nuevo();
    for (let s = 0; s <= 600; s += 5) apuntarTrabajo(r, tarea, T + s * 1000);
    expect(minutos(r)).toEqual([10]);
    apuntarTrabajo(r, tarea, T + 30 * 60_000);
    expect(r.list()).toHaveLength(2);
  });

  it('no cuenta doble si el cronómetro de la tarea está en marcha', () => {
    const r = nuevo();
    r.insert({ start: new Date(T).toISOString(), end: null, category: 'trabajo', projectId: null, taskId: 't1', device: null, app: null, origin: 'manual', note: null });
    apuntarTrabajo(r, tarea, T + 60_000);
    expect(r.list()).toHaveLength(1);
  });
});

describe('gestor de terminales del servidor', () => {
  it('apunta el tiempo de la tarea y no el de una completada', () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
    const t = { title: 't', notes: null, dueDate: null, dueTime: null, priority: 'media', projectId: null, weight: 1, completedAt: null };
    ctx.repos.tasks.insert({ ...t, id: 'abierta', status: 'pendiente' } as never);
    ctx.repos.tasks.insert({ ...t, id: 'hecha', status: 'completada' } as never);
    const gestor = crearGestorTerminales(ctx) as unknown as { d: { trabajo(id: string): void } };
    gestor.d.trabajo('abierta');
    gestor.d.trabajo('hecha');
    expect(ctx.repos.timeEntries.list().map((e) => e.taskId)).toEqual(['abierta']);
  });

  it('el reloj rápido de las terminales no consulta la base en cada vuelta', () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
    let consultas = 0;
    const get = ctx.repos.tasks.get.bind(ctx.repos.tasks);
    ctx.repos.tasks.get = (id) => (consultas++, get(id));
    const apuntar = medidorDeTrabajo(ctx, () => T);
    for (let i = 0; i < 50; i++) apuntar('t1');
    expect(consultas).toBe(1);
  });
});
