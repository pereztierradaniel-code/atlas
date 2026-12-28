import { describe, expect, it } from 'vitest';
import { leerNumero, mezclarBorradores, validarSerie, type Borrador } from '../src/shared/logic/gymDrafts';
import type { RoutineExercise, SetLog } from '../src/shared/types';

const plan: RoutineExercise[] = [{ exerciseId: 'b', sets: 3, reps: 10, weight: 15 }];
const guardada = (n: number, extra: Partial<SetLog> = {}): SetLog =>
  ({ id: `s${n}`, sessionId: 'A', exerciseId: 'b', setNumber: n, reps: 10, weight: 15, completed: true, isDemo: false, createdAt: '', updatedAt: '', ...extra });
const mezclar = (prev: Borrador[], saved: SetLog[], sessionId = 'A', quitados: string[] = []) =>
  mezclarBorradores(prev, { sessionId, saved, plan: sessionId === 'A' ? plan : [], quitados });

describe('borradores de series', () => {
  it('guardar una serie no borra lo escrito en las demás', () => {
    const inicial = mezclar([], []);
    const escrito = inicial.map((d, i) => ({ ...d, weight: String(31 + i), tocada: true }));
    const tras = mezclar(escrito, [guardada(1, { weight: 31 })]);
    expect(tras.map((d) => d.weight)).toEqual(['31', '32', '33']);
    expect(tras[0]!.saved?.id).toBe('s1');
  });

  it('no arrastra las series sin guardar de una sesión a otra', () => {
    const deA = [...mezclar([], []), { key: 'extra', sessionId: 'A', exerciseId: 'b', setNumber: 4, reps: '10', weight: '15' }];
    const enB = mezclar(deA, [guardada(1, { id: 'z', sessionId: 'B' })], 'B');
    expect(enB.map((d) => d.key)).toEqual(['z']);
  });

  it('conserva las series añadidas y no repone las quitadas', () => {
    const conExtra = [...mezclar([], []), { key: 'extra', sessionId: 'A', exerciseId: 'b', setNumber: 4, reps: '8', weight: '20' }];
    expect(mezclar(conExtra, []).map((d) => d.setNumber)).toEqual([1, 2, 3, 4]);
    expect(mezclar(conExtra, [], 'A', ['b#2']).map((d) => d.setNumber)).toEqual([1, 3, 4]);
    expect(mezclar(conExtra, [], 'A', ['b'])).toEqual([]);
  });

  it('una serie guardada y sin tocar sigue al dato del servidor', () => {
    const antes = mezclar([], [guardada(1)]);
    expect(mezclar(antes, [guardada(1, { weight: 22 })])[0]!.weight).toBe('22');
  });
});

describe('validación de una serie', () => {
  it('lee la coma decimal y no convierte el vacío en cero', () => {
    expect(leerNumero('12,5')).toBe(12.5);
    expect(leerNumero(' ')).toBeNull();
    expect(leerNumero('abc')).toBeNaN();
  });

  it('exige repeticiones enteras y avisa del peso vacío', () => {
    expect(validarSerie('', '10')).toEqual({ error: 'Escribe las repeticiones' });
    expect(validarSerie('8,5', '10')).toEqual({ error: 'Las repeticiones van sin decimales' });
    expect(validarSerie('0', '10')).toHaveProperty('error');
    expect(validarSerie('10', '-1')).toHaveProperty('error');
    expect(validarSerie('10', '')).toEqual({ reps: 10, weight: 0, sinPeso: true });
    expect(validarSerie('10', '12,5')).toEqual({ reps: 10, weight: 12.5, sinPeso: false });
  });
});
