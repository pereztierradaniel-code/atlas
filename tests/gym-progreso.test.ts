import { describe, expect, it } from 'vitest';
import { compareLastTwo, exerciseHistory } from '../src/shared/logic/gym';
import type { SetLog, WorkoutSession } from '../src/shared/types';

const session = { id: 's1', date: '2026-12-14', isDemo: false } as WorkoutSession;
const set = (weight: number, reps: number, completed = true) => ({ sessionId: 's1', exerciseId: 'e', weight, reps, completed }) as SetLog;

describe('progreso real (peso y repeticiones)', () => {
  it('usa la mejor serie combinando peso y repeticiones (Epley)', () => {
    const [p] = exerciseHistory([session], [set(55, 4), set(35, 24), set(80, 10, false)], 'e');
    expect(p!.topWeight).toBe(55);
    // 35×24 puntúa como 35×20 (58,3): gana el 55×4.
    expect(p!.strength).toBeCloseTo(55 * (1 + 4 / 30), 5);
  });

  it('con el mismo peso, más repeticiones puntúan más', () => {
    const a = exerciseHistory([session], [set(40, 8)], 'e')[0]!.strength;
    const b = exerciseHistory([session], [set(40, 12)], 'e')[0]!.strength;
    expect(b!).toBeGreaterThan(a!);
  });
});

describe('progreso real: los casos de Dani y los dropsets', () => {
  const punto = (...sets: SetLog[]) => exerciseHistory([session], sets, 'e')[0]!;
  const base = (): number => punto(set(30, 12)).strength!;

  it('más peso con algo menos de repeticiones es progreso (30×12 → 40×10)', () => {
    expect(punto(set(40, 10)).strength!).toBeGreaterThan(base());
  });
  it('mismo peso con más repeticiones es progreso (30×12 → 30×15)', () => {
    expect(punto(set(30, 15)).strength!).toBeGreaterThan(base());
  });
  it('mucho menos peso no es progreso aunque haya más repeticiones (30×12 → 15×20)', () => {
    expect(punto(set(15, 20)).strength!).toBeLessThan(base());
  });
  it('por encima de 20 repeticiones no suma más', () => {
    expect(punto(set(35, 26), set(50, 8)).strength!).toBeCloseTo(50 * (1 + 8 / 30), 5);
  });
  it('un dropset (0 reps) cuenta por los kilos y no entra en el progreso real', () => {
    const p = punto(set(20, 0), set(15, 0), set(10, 0));
    expect(p.topWeight).toBe(20);
    expect(p.strength).toBeNull();
  });
  it('entre dos dropsets solo se compara el peso', () => {
    const otra = { id: 's2', date: '2026-12-22', isDemo: false } as WorkoutSession;
    const pts = exerciseHistory([session, otra], [set(20, 0), { ...set(25, 0), sessionId: 's2' }], 'e');
    expect(compareLastTwo(pts)!.map((c) => c.kind)).toEqual(['peso']);
  });
});
