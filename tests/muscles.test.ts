import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { GRUPOS, nivelSeries, normalizarGrupo, seriesPorMusculo } from '../src/shared/logic/muscles';

describe('músculos', () => {
  it('son 17 grupos', () => {
    expect(GRUPOS).toHaveLength(17);
  });
  it('normaliza sin tildes ni mayúsculas y con sinónimos', () => {
    expect(normalizarGrupo('Bíceps')).toEqual(['biceps']);
    expect(normalizarGrupo('DELTOIDES')).toEqual(['hombro']);
    expect(normalizarGrupo('Espalda')).toEqual(['dorsal']);
    expect(normalizarGrupo('espalda alta')).toEqual(['espalda-alta']);
    expect(normalizarGrupo('Core')).toEqual(['abdomen']);
    expect(normalizarGrupo('Femoral')).toEqual(['isquio']);
    expect(normalizarGrupo('sóleo')).toEqual(['gemelo']);
    expect(normalizarGrupo('Pecho, tríceps')).toEqual(['pecho', 'triceps']);
    expect(normalizarGrupo('Pierna')).toEqual(['cuadriceps', 'isquio', 'gluteo']);
    expect(normalizarGrupo('cardio')).toEqual([]);
    expect(normalizarGrupo(null)).toEqual([]);
  });
  it('cuenta las series hechas; pierna se reparte y lo desconocido va a «sin asignar»', () => {
    const ex = new Map([
      ['a', { name: 'Press banca', muscleGroup: 'Pecho' }],
      ['b', { name: 'Sentadilla', muscleGroup: 'Pierna' }],
      ['c', { name: 'Remo raro', muscleGroup: 'Brazo de gitano' }],
    ]);
    const sets = [
      { exerciseId: 'a', completed: true },
      { exerciseId: 'a', completed: true },
      { exerciseId: 'a', completed: false },
      { exerciseId: 'b', completed: true },
      { exerciseId: 'b', completed: true },
      { exerciseId: 'b', completed: true },
      { exerciseId: 'c', completed: true },
    ];
    const r = seriesPorMusculo(sets, ex);
    expect(r.series.pecho).toBe(2);
    expect(r.series.cuadriceps).toBe(1);
    expect(r.series.isquio).toBe(1);
    expect(r.series.gluteo).toBe(1);
    expect(r.series.biceps).toBe(0);
    expect(r.sinAsignar).toEqual([{ grupo: 'Brazo de gitano', ejercicios: ['Remo raro'], series: 1 }]);
  });
  it('admite series parciales con «músculo:peso», también con coma decimal', () => {
    const ex = new Map([['s', { name: 'Sentadilla', muscleGroup: 'Cuádriceps, Glúteo, Isquios:0.5' }], ['j', { name: 'Jalón', muscleGroup: 'Dorsal:0,5, Espalda alta:0,5' }]]);
    const r = seriesPorMusculo([{ exerciseId: 's', completed: true }, { exerciseId: 's', completed: true }, { exerciseId: 'j', completed: true }], ex);
    expect([r.series.cuadriceps, r.series.gluteo, r.series.isquio]).toEqual([2, 2, 1]);
    expect([r.series.dorsal, r.series['espalda-alta']]).toEqual([0.5, 0.5]);
    expect(r.sinAsignar).toEqual([]);
    expect(normalizarGrupo('Isquios:0.5')).toEqual(['isquio']);
  });
  it('niveles por series: 0, 1-3, 4-7, 8-11, 12-15, 16+', () => {
    expect([0, 1, 3, 4, 7, 8, 11, 12, 15, 16, 40].map(nivelSeries)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
});

let ctx: AppContext;
let app: Hono;
const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  app = createApp(ctx, { ai: null });
});

describe('músculos: API', () => {
  it('suma las series de las sesiones del rango', async () => {
    const e = ctx.repos.exercises.insert({ name: 'Curl', muscleGroup: 'Bíceps' });
    const s1 = ctx.repos.sessions.insert({ title: 'Brazo', date: '2026-12-02', status: 'completada', routineId: null, notes: null });
    const s2 = ctx.repos.sessions.insert({ title: 'Brazo', date: '2026-11-20', status: 'completada', routineId: null, notes: null });
    for (const sessionId of [s1.id, s1.id, s2.id]) ctx.repos.sets.insert({ sessionId, exerciseId: e.id, setNumber: 1, reps: 10, weight: 12, completed: true });
    const res = await app.request('/api/gym/muscles?from=2026-11-28&to=2026-12-04', { headers: H });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.series.biceps).toBe(2);
    expect((await app.request('/api/gym/muscles?from=x', { headers: H })).status).toBe(400);
  });
});
