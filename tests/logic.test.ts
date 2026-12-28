import { describe, expect, it } from 'vitest';
import { addDays, dayRange, isoWeekday, todayIn, zonedToUtc, toTimeStr } from '../src/shared/time';
import { classifyDay, mergeIntervals, minutesByKey, subtract } from '../src/shared/logic/intervals';
import { dailyTotals, goalFor, macrosFor, ringStats, toBaseAmount } from '../src/shared/logic/nutrition';
import { balanceSummary, incomeVsExpense, monthlySeries, parseAmount, parseCsv, parseDate, sumExpenses } from '../src/shared/logic/finance';
import { progressHistory, projectProgress, sortTasks } from '../src/shared/logic/projects';
import { compareLastTwo, cycleRoutineId, exerciseHistory, plannedSets, restartCycleOn, routineForDate } from '../src/shared/logic/gym';
import { economicRelevance } from '../src/shared/logic/news';
import type { Account, Food, MealEntry, SetLog, Task, TimeEntry, Transaction, WorkoutSession } from '../src/shared/types';

const base = { isDemo: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };

describe('time', () => {
  it('convierte hora local de Madrid a UTC respetando el horario de verano', () => {
    expect(zonedToUtc('2026-07-01', '10:00', 'Europe/Madrid').toISOString()).toBe('2026-07-01T08:00:00.000Z');
    expect(zonedToUtc('2026-01-15', '10:00', 'Europe/Madrid').toISOString()).toBe('2026-01-15T09:00:00.000Z');
  });
  it('los dias de cambio de hora duran 23 y 25 horas', () => {
    const [s1, e1] = dayRange('2026-03-29', 'Europe/Madrid');
    expect((e1 - s1) / 3600_000).toBe(23);
    const [s2, e2] = dayRange('2026-10-25', 'Europe/Madrid');
    expect((e2 - s2) / 3600_000).toBe(25);
  });
  it('calcula hoy y la hora en la zona configurada', () => {
    const now = new Date('2026-10-20T23:30:00Z');
    expect(todayIn('Europe/Madrid', now)).toBe('2026-10-21');
    expect(todayIn('America/Mexico_City', now)).toBe('2026-10-20');
    expect(toTimeStr(now, 'Europe/Madrid')).toBe('01:30');
  });
  it('aritmetica de fechas', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(isoWeekday('2026-10-19')).toBe(1); // lunes
    expect(isoWeekday('2026-10-25')).toBe(7); // domingo
  });
});

const entry = (start: string, end: string | null, category: TimeEntry['category'], extra: Partial<TimeEntry> = {}): TimeEntry => ({
  ...base, id: Math.random().toString(36), start, end, category, projectId: null, taskId: null, device: null, app: null, origin: 'manual', note: null, ...extra,
});

describe('intervalos sin doble conteo', () => {
  it('fusiona solapes', () => {
    expect(mergeIntervals([[0, 10], [5, 15], [20, 30], [30, 31]])).toEqual([[0, 15], [20, 31]]);
    expect(subtract([[0, 10]], [[2, 4], [6, 8]])).toEqual([[0, 2], [4, 6], [8, 10]]);
  });
  it('un minuto solapado cuenta solo una vez y el trabajo tiene prioridad', () => {
    const range: [number, number] = [Date.parse('2026-10-20T00:00:00Z'), Date.parse('2026-10-21T00:00:00Z')];
    const entries = [
      entry('2026-10-20T10:00:00Z', '2026-10-20T12:00:00Z', 'trabajo'),
      entry('2026-10-20T11:00:00Z', '2026-10-20T13:00:00Z', 'ocio'),
      entry('2026-10-20T12:30:00Z', '2026-10-20T13:30:00Z', 'ocio'),
      entry('2026-10-20T23:00:00Z', '2026-10-21T02:00:00Z', 'ocio'), // se recorta al dia
    ];
    const d = classifyDay(entries, range);
    expect(d.minutes.trabajo).toBe(120);
    expect(d.minutes.ocio).toBe(90 + 60);
    expect(d.unclassifiedMinutes).toBe(1440 - 120 - 150);
    expect(d.minutes.trabajo + d.minutes.ocio + d.minutes.otro + d.unclassifiedMinutes).toBe(1440);
  });
  it('agrupa por proyecto sin duplicar intervalos solapados', () => {
    const e = [
      entry('2026-10-20T10:00:00Z', '2026-10-20T11:00:00Z', 'trabajo', { projectId: 'p1' }),
      entry('2026-10-20T10:30:00Z', '2026-10-20T11:30:00Z', 'trabajo', { projectId: 'p1' }),
      entry('2026-10-20T10:00:00Z', '2026-10-20T10:15:00Z', 'trabajo', { projectId: 'p2' }),
    ];
    const m = minutesByKey(e, (x) => x.projectId, null);
    expect(m.get('p1')).toBe(90);
    expect(m.get('p2')).toBe(15);
  });
  it('un cronometro en marcha cuenta hasta ahora', () => {
    const now = Date.parse('2026-10-20T10:30:00Z');
    const m = minutesByKey([entry('2026-10-20T10:00:00Z', null, 'trabajo', { taskId: 't' })], (x) => x.taskId, null, now);
    expect(m.get('t')).toBe(30);
  });
});

const food = (extra: Partial<Food> = {}): Food => ({
  ...base, id: 'f1', name: 'Huevo', basis: 'g', kcalPer100: 143, proteinPer100: 12.6, carbsPer100: 0.7, fatPer100: 9.5, unitSize: 60, unitName: 'huevo', favorite: false, source: 'manual', ...extra,
});

describe('nutricion', () => {
  it('calcula macros por gramos y por unidades', () => {
    expect(macrosFor(food(), 100, 'g').kcal).toBeCloseTo(143);
    expect(macrosFor(food(), 2, 'unidad').kcal).toBeCloseTo(143 * 1.2);
    expect(() => toBaseAmount(food({ unitSize: null }), 1, 'unidad')).toThrow();
    expect(() => toBaseAmount(food(), 100, 'ml')).toThrow();
  });
  it('suma solo los registros del dia seleccionado', () => {
    const meals: MealEntry[] = [
      { ...base, id: 'm1', date: '2026-10-20', slot: 'desayuno', foodId: 'f1', quantity: 2, unit: 'unidad', origin: 'manual', note: null },
      { ...base, id: 'm2', date: '2026-10-19', slot: 'cena', foodId: 'f1', quantity: 100, unit: 'g', origin: 'manual', note: null },
    ];
    const r = dailyTotals(meals, new Map([['f1', food()]]), '2026-10-20');
    expect(r.entries).toBe(1);
    expect(r.totals.kcal).toBeCloseTo(171.6);
  });
  it('anillo: restante, porcentaje y ausencia de objetivo', () => {
    expect(ringStats(1800, 2400)).toEqual({ consumed: 1800, goal: 2400, remaining: 600, pct: 75 });
    expect(ringStats(2600, 2400).remaining).toBe(-200);
    expect(ringStats(500, null)).toEqual({ consumed: 500, goal: null, remaining: null, pct: null });
  });
  it('usa el objetivo vigente en cada fecha', () => {
    const goals = [
      { ...base, id: 'g1', validFrom: '2026-01-01', kcal: 2000, protein: null, carbs: null, fat: null },
      { ...base, id: 'g2', validFrom: '2026-10-01', kcal: 2400, protein: null, carbs: null, fat: null },
    ];
    expect(goalFor(goals, '2026-09-30')?.kcal).toBe(2000);
    expect(goalFor(goals, '2026-10-20')?.kcal).toBe(2400);
    expect(goalFor(goals, '2025-12-31')).toBeNull();
  });
});

const account = (id: string, extra: Partial<Account> = {}): Account => ({
  ...base, id, name: id, institution: null, type: 'corriente', currency: 'EUR', balance: 1000, balanceDate: '2026-10-20T00:00:00Z', balanceOrigin: 'manual', includeInTotal: true, mirrorOfAccountId: null, ...extra,
});
const tx = (id: string, date: string, amount: number, type: Transaction['type'], extra: Partial<Transaction> = {}): Transaction => ({
  ...base, id, accountId: 'a', date, amount, description: id, category: 'X', type, status: 'confirmada', transferGroupId: null, origin: 'manual', externalId: null, ...extra,
});

describe('finanzas', () => {
  it('no suma cuentas espejo, excluidas ni de otra moneda, y separa origenes', () => {
    const s = balanceSummary(
      [account('a'), account('card', { mirrorOfAccountId: 'a' }), account('usd', { currency: 'USD' }), account('off', { includeInTotal: false }), account('demo', { balanceOrigin: 'demo', balance: 50 })],
      'EUR',
    );
    expect(s.total).toBe(1050);
    expect(s.bySource).toEqual({ synced: 0, manual: 1000, demo: 50 });
    expect(s.excluded).toHaveLength(3);
    expect(s.otherCurrencies).toEqual(['USD']);
  });
  it('las transferencias internas y los pendientes no son gastos ni ingresos', () => {
    const txs = [
      tx('nomina', '2026-10-01', 2000, 'ingreso'),
      tx('super', '2026-10-02', -100, 'gasto'),
      tx('t-out', '2026-10-03', -300, 'transferencia', { transferGroupId: 'g' }),
      tx('t-in', '2026-10-03', 300, 'transferencia', { transferGroupId: 'g', accountId: 'b' }),
      tx('pend', '2026-10-04', -50, 'gasto', { status: 'pendiente' }),
    ];
    expect(sumExpenses(txs, '2026-10-01', '2026-10-31')).toBe(100);
    const r = incomeVsExpense(txs, '2026-10-01', '2026-10-31');
    expect(r.expensePctOfIncome).toBe(5);
    expect(r.savingsPct).toBe(95);
  });
  it('reconstruye el saldo de cierre mensual desde el saldo actual', () => {
    const txs = [tx('oct', '2026-10-05', -200, 'gasto'), tx('sep', '2026-09-05', 1000, 'ingreso')];
    const series = monthlySeries(txs, [account('a', { balance: 800 })], ['2026-08', '2026-09', '2026-10']);
    expect(series.map((s) => s.balance)).toEqual([0, 1000, 800]);
    expect(series[1]!.income).toBe(1000);
    expect(series[2]!.expense).toBe(200);
  });
  it('analiza CSV con comillas, separador ; e importes europeos', () => {
    const rows = parseCsv('Fecha;Concepto;Importe\n"01/10/2026";"Compra; tienda ""A""";-1.234,56\n02/10/2026;Nomina;2.100,00\n');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual(['01/10/2026', 'Compra; tienda "A"', '-1.234,56']);
    expect(parseAmount('-1.234,56')).toBe(-1234.56);
    expect(parseAmount('1,234.56 EUR')).toBe(1234.56);
    expect(parseAmount('(45,00)')).toBe(-45);
    expect(parseAmount('abc')).toBeNull();
    expect(parseDate('01/10/2026', 'DD/MM/YYYY')).toBe('2026-10-01');
    expect(parseDate('2026-02-30', 'YYYY-MM-DD')).toBeNull();
  });
});

const task = (id: string, status: Task['status'], weight: number, extra: Partial<Task> = {}): Task => ({
  ...base, id, title: id, notes: null, dueDate: null, dueTime: null, priority: 'media', status, projectId: 'p', weight, completedAt: null, ...extra,
});

describe('proyectos', () => {
  it('progreso ponderado que ignora canceladas', () => {
    expect(projectProgress([task('a', 'completada', 3), task('b', 'pendiente', 1), task('c', 'cancelada', 10)])).toBe(75);
    expect(projectProgress([])).toBeNull();
  });
  it('reconstruye el progreso historico a partir de fechas de creacion y finalizacion', () => {
    const tasks = [
      task('a', 'completada', 1, { createdAt: '2026-10-01T09:00:00Z', completedAt: '2026-10-05T09:00:00Z' }),
      task('b', 'pendiente', 1, { createdAt: '2026-10-03T09:00:00Z' }),
    ];
    const h = progressHistory(tasks, ['2026-09-30', '2026-10-02', '2026-10-04', '2026-10-06'], (iso) => iso.slice(0, 10));
    expect(h).toEqual([null, 0, 0, 50]);
  });
  it('ordena por estado, prioridad y fecha', () => {
    const sorted = sortTasks([task('b', 'pendiente', 1, { priority: 'baja' }), task('done', 'completada', 1, { priority: 'alta' }), task('a', 'pendiente', 1, { priority: 'alta' })]);
    expect(sorted.map((t) => t.id)).toEqual(['a', 'b', 'done']);
  });
  it('pone primero las que están en progreso, cada grupo por prioridad', () => {
    const sorted = sortTasks([
      task('p-alta', 'pendiente', 1, { priority: 'alta' }),
      task('e-baja', 'en_progreso', 1, { priority: 'baja' }),
      task('hecha', 'completada', 1, { priority: 'alta' }),
      task('p-baja', 'pendiente', 1, { priority: 'baja' }),
      task('e-alta', 'en_progreso', 1, { priority: 'alta' }),
    ]);
    expect(sorted.map((t) => t.id)).toEqual(['e-alta', 'e-baja', 'p-alta', 'p-baja', 'hecha']);
  });
});

describe('gimnasio', () => {
  const sessions: WorkoutSession[] = [
    { ...base, id: 's1', routineId: null, title: 'A', date: '2026-10-01', status: 'completada', notes: null },
    { ...base, id: 's2', routineId: null, title: 'A', date: '2026-10-08', status: 'completada', notes: null },
  ];
  const set = (id: string, sessionId: string, reps: number, weight: number, completed = true): SetLog => ({ ...base, id, sessionId, exerciseId: 'press', setNumber: 1, reps, weight, completed });
  it('historial solo con series completadas y comparacion de mejoras', () => {
    const sets = [set('1', 's1', 8, 70), set('2', 's1', 6, 72.5), set('3', 's2', 8, 72.5), set('4', 's2', 10, 80, false)];
    const h = exerciseHistory(sessions, sets, 'press');
    expect(h.map((p) => p.topWeight)).toEqual([72.5, 72.5]);
    const cmp = compareLastTwo(h)!;
    expect(cmp.find((c) => c.kind === 'repeticiones')).toMatchObject({ previous: 6, current: 8, delta: 2 });
    expect(compareLastTwo(h.slice(0, 1))).toBeNull();
  });
  it('elige la rutina programada para el dia de la semana', () => {
    const r = [{ ...base, id: 'r', name: 'Pierna', weekdays: [2, 5], exercises: [] }];
    expect(routineForDate(r, '2026-10-20')?.name).toBe('Pierna'); // martes
    expect(routineForDate(r, '2026-10-21')).toBeNull();
  });

  describe('ciclo rotativo (entreno L-M-X, descanso J, entreno V-S, descanso D)', () => {
    const cycle = { routineIds: ['pth', 'eb', 'p'], trainingWeekdays: [1, 2, 3, 5, 6], anchorDate: '2026-11-30' };
    const semana = (lunes: string) => Array.from({ length: 7 }, (_, i) => cycleRoutineId(cycle, addDays(lunes, i)));
    it('reproduce la semana del 30 de noviembre', () => {
      expect(semana('2026-11-30')).toEqual(['pth', 'eb', 'p', null, 'pth', 'eb', null]);
    });
    it('la semana siguiente sigue la rotacion donde se quedo', () => {
      expect(semana('2026-12-07')).toEqual(['p', 'pth', 'eb', null, 'p', 'pth', null]);
    });
    it('tambien calcula hacia atras del dia de referencia', () => {
      expect(semana('2026-11-23')).toEqual(['eb', 'p', 'pth', null, 'eb', 'p', null]);
    });
    it('sin rutinas o sin dias de entreno no hay rutina', () => {
      expect(cycleRoutineId({ ...cycle, routineIds: [] }, '2026-11-30')).toBeNull();
      expect(cycleRoutineId({ ...cycle, trainingWeekdays: [] }, '2026-11-30')).toBeNull();
    });
    it('routineForDate usa el ciclo si ninguna rutina tiene ese dia fijo', () => {
      const rs = [
        { ...base, id: 'pth', name: 'Pecho', weekdays: [], exercises: [] },
        { ...base, id: 'eb', name: 'Espalda', weekdays: [], exercises: [] },
        { ...base, id: 'p', name: 'Pierna', weekdays: [], exercises: [] },
      ];
      expect(routineForDate(rs, '2026-12-01', cycle)?.name).toBe('Espalda');
      expect(routineForDate(rs, '2026-12-03', cycle)).toBeNull();
      expect(routineForDate(rs, '2026-12-01', null)).toBeNull();
    });
    it('reiniciar el ciclo hace que la rutina elegida toque ese dia y sigan las demas en orden', () => {
      const c = restartCycleOn(cycle, '2026-12-01', 'p');
      expect(cycleRoutineId(c, '2026-12-01')).toBe('p');
      expect(cycleRoutineId(c, '2026-12-02')).toBe('pth');
      expect(cycleRoutineId(c, '2026-12-04')).toBe('eb');
    });
  });

  it('series planificadas: detalle por serie con calentamiento, o iguales si no hay detalle', () => {
    const banca = { exerciseId: 'b', sets: 5, reps: 12, weight: null, plan: [
      { reps: 12, weight: null, warmup: true, label: null },
      { reps: 15, weight: 40, warmup: false, label: null },
    ] };
    expect(plannedSets(banca)).toEqual([
      { setNumber: 1, reps: 12, weight: null, warmup: true, label: null },
      { setNumber: 2, reps: 15, weight: 40, warmup: false, label: null },
    ]);
    expect(plannedSets({ exerciseId: 'x', sets: 2, reps: 10, weight: 20 })).toEqual([
      { setNumber: 1, reps: 10, weight: 20, warmup: false, label: null },
      { setNumber: 2, reps: 10, weight: 20, warmup: false, label: null },
    ]);
  });
});

describe('noticias', () => {
  it('detecta relevancia economica con motivos', () => {
    const r = economicRelevance('El BCE mantiene los tipos de interés ante la inflación');
    expect(r.reasons).toEqual(expect.arrayContaining(['Tipos de interés', 'Bancos centrales', 'Inflación']));
    expect(r.score).toBeGreaterThanOrEqual(60);
    expect(economicRelevance('Resultado del partido de futbol').score).toBe(0);
  });
});
