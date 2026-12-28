import { describe, expect, it } from 'vitest';
import { planificar, validatePlan, aMin, nivel, ordenTareas, type EntradaPlan, type TareaPendiente, type Plan } from '../src/shared/logic/organizer';

const t = (o: Partial<TareaPendiente> & { id: string }): TareaPendiente => ({ title: o.id, prioridad: 'media', minutos: 60, exigente: false, dueDate: null, dueTime: null, ...o });
const base = (o: Partial<EntradaPlan> = {}): EntradaPlan => ({
  date: '2026-12-07',
  energia: 4,
  animo: 4,
  imprevistoMin: 0,
  inicio: '09:00',
  fin: '21:00',
  eventos: [],
  tareas: [],
  ...o,
});
const propuestos = (p: Plan) => p.despues.filter((b) => !b.fijo);

describe('organizador: reglas', () => {
  it('lo fijo no se mueve y nada se solapa con ello', () => {
    const e = base({ eventos: [{ id: 'e1', title: 'Médico', start: '10:00', end: '11:00' }], tareas: [t({ id: 'a', minutos: 120 })] });
    const p = planificar(e);
    expect(p.despues.find((b) => b.id === 'e1')).toMatchObject({ start: '10:00', end: '11:00', fijo: true });
    expect(validatePlan(e, p)).toEqual([]);
    const a = propuestos(p)[0]!;
    expect(aMin(a.start) >= aMin('11:00') || aMin(a.end) <= aMin('10:00')).toBe(true);
  });

  it('importancia antes que energía: lo alto entra primero', () => {
    const e = base({ tareas: [t({ id: 'baja', prioridad: 'baja' }), t({ id: 'alta', prioridad: 'alta' })] });
    const p = planificar(e);
    expect(propuestos(p).map((b) => b.taskId)).toEqual(['alta', 'baja']);
  });

  it('con energía 1 o 2: máximo 6 h y 15 min entre bloques', () => {
    const e = base({ energia: 2, tareas: Array.from({ length: 6 }, (_, i) => t({ id: `t${i}`, minutos: 90 })) });
    const p = planificar(e);
    const total = propuestos(p).reduce((a, b) => a + aMin(b.end) - aMin(b.start), 0);
    expect(total).toBeLessThanOrEqual(360);
    expect(p.aplazadas.length).toBeGreaterThan(0);
    const orden = [...propuestos(p)].sort((a, b) => aMin(a.start) - aMin(b.start));
    for (let i = 1; i < orden.length; i++) expect(aMin(orden[i]!.start) - aMin(orden[i - 1]!.end)).toBeGreaterThanOrEqual(15);
    expect(validatePlan(e, p)).toEqual([]);
  });

  it('con energía baja, lo exigente no abre el día', () => {
    const e = base({ energia: 1, tareas: [t({ id: 'dura', prioridad: 'alta', exigente: true }), t({ id: 'suave', prioridad: 'media' })] });
    const p = planificar(e);
    const primero = [...propuestos(p)].sort((a, b) => aMin(a.start) - aMin(b.start))[0]!;
    expect(primero.taskId).toBe('suave');
    expect(validatePlan(e, p)).toEqual([]);
  });

  it('si algo se aplaza, no entra nada menos importante en su lugar', () => {
    // Ventana de 2 h: la alta de 3 h no cabe; la baja de 1 h no puede entrar en su lugar.
    const e = base({ inicio: '09:00', fin: '11:00', tareas: [t({ id: 'alta', prioridad: 'alta', minutos: 180 }), t({ id: 'baja', prioridad: 'baja', minutos: 60 })] });
    const p = planificar(e);
    expect(p.aplazadas).toEqual(['alta', 'baja']);
    expect(validatePlan(e, p)).toEqual([]);
  });

  it('las fechas límite se respetan: lo que vence hoy va antes y acaba antes de su hora', () => {
    const e = base({ tareas: [t({ id: 'otra', prioridad: 'media' }), t({ id: 'vence', prioridad: 'media', dueDate: '2026-12-07', dueTime: '10:30' })] });
    const p = planificar(e);
    const v = propuestos(p).find((b) => b.taskId === 'vence')!;
    expect(aMin(v.end)).toBeLessThanOrEqual(aMin('10:30'));
    expect(validatePlan(e, p)).toEqual([]);
  });

  it('el imprevisto reserva tiempo al final del día', () => {
    const e = base({ inicio: '09:00', fin: '12:00', imprevistoMin: 60, tareas: [t({ id: 'a', minutos: 150 })] });
    expect(planificar(e).aplazadas).toEqual(['a']);
  });

  it('explica el porqué', () => {
    const p = planificar(base({ energia: 2, tareas: [t({ id: 'a' })] }));
    expect(p.porQue.join(' ')).toMatch(/energía/i);
  });
});

describe('organizador: orden de prioridad de Dani (9 niveles)', () => {
  const pronto = '2026-12-09';
  const atrasada = '2026-12-01';
  const casos = [
    ['pronto-alta', 'alta', pronto],
    ['atrasada-alta', 'alta', atrasada],
    ['pronto-media', 'media', pronto],
    ['atrasada-media', 'media', atrasada],
    ['sin-alta', 'alta', null],
    ['pronto-baja', 'baja', pronto],
    ['atrasada-baja', 'baja', atrasada],
    ['sin-media', 'media', null],
    ['sin-baja', 'baja', null],
  ] as const;
  const tareas = casos.map(([id, prioridad, dueDate]) => t({ id, prioridad, dueDate, minutos: 15 }));

  it('ordena por los nueve niveles', () => {
    const e = base({ tareas: [...tareas].reverse() });
    expect(ordenTareas(e).map((x) => x.id)).toEqual(casos.map((c) => c[0]));
    const p = planificar(e);
    expect(propuestos(p).map((b) => b.taskId)).toEqual(casos.map((c) => c[0]));
    expect(validatePlan(e, p)).toEqual([]);
  });

  it('lo que vence hoy cuenta como «dentro de poco», no como atrasado', () => {
    expect(nivel('2026-12-07', { prioridad: 'alta', dueDate: '2026-12-07' })).toBe(1);
  });
});

describe('organizador: el validador caza planes que rompen las reglas', () => {
  const e = base({ energia: 2, eventos: [{ id: 'e1', title: 'Clase', start: '12:00', end: '13:00' }], tareas: [t({ id: 'a', exigente: true, prioridad: 'alta' }), t({ id: 'b', prioridad: 'baja' })] });
  const ok = planificar(e);
  const mod = (f: (p: Plan) => void) => {
    const p = structuredClone(ok);
    f(p);
    return validatePlan(e, p);
  };
  it('el plan propio pasa', () => expect(validatePlan(e, ok)).toEqual([]));
  it('mover lo fijo', () => expect(mod((p) => (p.despues.find((b) => b.id === 'e1')!.start = '12:15')).join()).toMatch(/fijo/i));
  it('solapes', () =>
    expect(
      mod((p) => {
        const b = p.despues.find((x) => x.taskId === 'b')!;
        b.start = '12:00';
        b.end = '13:00';
      }).join(),
    ).toMatch(/choca|solapa/i));
  it('fuera del horario', () =>
    expect(
      mod((p) => {
        const b = p.despues.find((x) => x.taskId === 'b')!;
        b.start = '21:00';
        b.end = '22:00';
      }).join(),
    ).toMatch(/horario/i));
  it('tareas inventadas', () => expect(mod((p) => p.despues.push({ ...p.despues.find((x) => !x.fijo)!, id: 'z', taskId: 'inventada', start: '19:00', end: '19:30' })).join()).toMatch(/no existe|inventada/i));
  it('lo exigente abriendo el día con energía baja', () =>
    expect(
      mod((p) => {
        const a = p.despues.find((x) => x.taskId === 'a')!;
        a.start = '09:00';
        a.end = '10:00';
        const b = p.despues.find((x) => x.taskId === 'b')!;
        b.start = '15:00';
        b.end = '16:00';
      }).join(),
    ).toMatch(/exigente/i));
  it('pasarse de 6 h con energía baja', () =>
    expect(
      mod((p) => {
        const b = p.despues.find((x) => x.taskId === 'b')!;
        b.start = '13:15';
        b.end = '20:30';
      }).join(),
    ).toMatch(/6 h/i));
});

describe('organizador: 100 combinaciones al azar siempre válidas', () => {
  let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  for (let k = 0; k < 100; k++) {
    const eventos = Array.from({ length: Math.floor(r() * 4) }, (_, i) => {
      const st = 9 * 60 + Math.floor(r() * 40) * 15;
      return { id: `e${i}`, title: `Evento ${i}`, start: hhmm(st), end: hhmm(Math.min(21 * 60, st + 15 * (1 + Math.floor(r() * 8)))) };
    });
    const tareas = Array.from({ length: Math.floor(r() * 9) }, (_, i) =>
      t({
        id: `t${i}`,
        prioridad: pick(['alta', 'media', 'baja'] as const),
        minutos: 15 * (1 + Math.floor(r() * 12)),
        exigente: r() < 0.4,
        dueDate: r() < 0.3 ? '2026-12-07' : r() < 0.2 ? '2026-12-05' : null,
        dueTime: r() < 0.15 ? hhmm(10 * 60 + Math.floor(r() * 30) * 15) : null,
      }),
    );
    const e = base({ energia: 1 + Math.floor(r() * 5), animo: 1 + Math.floor(r() * 5), imprevistoMin: pick([0, 0, 30, 60, 120]), eventos, tareas });
    it(`combinación ${k + 1}`, () => {
      const p = planificar(e);
      expect(validatePlan(e, p)).toEqual([]);
      expect(new Set([...propuestos(p).map((b) => b.taskId), ...p.aplazadas]).size).toBe(tareas.length);
    });
  }
});
