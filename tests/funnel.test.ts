import { describe, expect, it } from 'vitest';
import { funnel, weekStart } from '../src/shared/logic/funnel';

type T = Parameters<typeof funnel>[0][number];
const t = (o: Partial<T>): T => ({ dueDate: '2026-12-02', status: 'pendiente', completedAt: null, projectId: null, ...o });

describe('embudo del plan a lo hecho', () => {
  it('la semana empieza en lunes', () => {
    expect(weekStart('2026-12-04')).toBe('2026-11-30'); // viernes
    expect(weekStart('2026-11-30')).toBe('2026-11-30'); // lunes
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // domingo
  });

  it('cuenta planeadas, empezadas, hechas y a tiempo de lunes a hoy', () => {
    const tasks = [
      t({ status: 'pendiente' }),
      t({ status: 'en_progreso' }),
      t({ status: 'completada', completedAt: '2026-12-02T10:00:00Z' }), // a tiempo
      t({ status: 'completada', completedAt: '2026-12-03T10:00:00Z' }), // tarde
      t({ status: 'cancelada' }), // no cuenta
      t({ dueDate: '2026-11-29', status: 'completada', completedAt: '2026-11-29T10:00:00Z' }), // semana anterior
      t({ dueDate: '2026-12-05' }), // futuro
      t({ dueDate: null }), // sin fecha
    ];
    expect(funnel(tasks, '2026-12-04')).toEqual({ planeadas: 4, empezadas: 3, hechas: 2, aTiempo: 1 });
  });

  it('filtra por proyecto', () => {
    const tasks = [t({ projectId: 'a' }), t({ projectId: 'b', status: 'completada', completedAt: '2026-12-01T09:00:00Z' })];
    expect(funnel(tasks, '2026-12-04', 'b')).toEqual({ planeadas: 1, empezadas: 1, hechas: 1, aTiempo: 1 });
  });

  it('sin tareas da ceros', () => {
    expect(funnel([], '2026-12-04')).toEqual({ planeadas: 0, empezadas: 0, hechas: 0, aTiempo: 0 });
  });
});
