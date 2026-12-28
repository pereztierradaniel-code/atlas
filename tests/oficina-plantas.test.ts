import { describe, it, expect } from 'vitest';
import { openDatabase } from '../src/server/db/db';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { PlanificadorRutinas, siguienteEjecucion, fechaLocal, type PeticionRutina } from '../src/server/oficina/plantas/rutinas';
import { CoordinadorPlanta2, PLANTA_2 } from '../src/server/oficina/plantas/planta2';
import { registroPlantas } from '../src/server/oficina/plantas/registro';

// Fechas en hora local: el 2026-11-21 es sábado.
const L = (d: number, h = 0, m = 0) => new Date(2026, 10, d, h, m, 0, 0);

describe('siguienteEjecucion', () => {
  it('diaria: hoy si la hora aún no pasó, mañana si ya pasó o es justo ahora', () => {
    const p = { hora: '08:30', frecuencia: 'diaria' as const, dias: [] };
    expect(siguienteEjecucion(p, L(21, 7, 0))).toEqual(L(21, 8, 30));
    expect(siguienteEjecucion(p, L(21, 8, 30))).toEqual(L(22, 8, 30));
    expect(siguienteEjecucion(p, L(21, 23, 59))).toEqual(L(22, 8, 30));
  });
  it('semanal: usa un solo día de la semana', () => {
    const p = { hora: '09:00', frecuencia: 'semanal' as const, dias: [1, 3] }; // lunes (el miércoles sobra)
    expect(siguienteEjecucion(p, L(21, 10))).toEqual(L(23, 9, 0)); // sábado → lunes 23
    expect(siguienteEjecucion(p, L(23, 9, 0))).toEqual(L(30, 9, 0)); // justo a la hora → la semana siguiente
  });
  it('dias: elige el más próximo entre varios', () => {
    const p = { hora: '18:15', frecuencia: 'dias' as const, dias: [1, 3, 5] };
    expect(siguienteEjecucion(p, L(21, 10))).toEqual(L(23, 18, 15)); // lunes
    expect(siguienteEjecucion(p, L(23, 19))).toEqual(L(25, 18, 15)); // miércoles
    expect(siguienteEjecucion({ ...p, dias: [6] }, L(21, 10))).toEqual(L(21, 18, 15)); // hoy sábado
  });
  it('devuelve null con programaciones no válidas', () => {
    expect(siguienteEjecucion({ hora: '25:00', frecuencia: 'diaria', dias: [] }, L(21))).toBeNull();
    expect(siguienteEjecucion({ hora: '08:00', frecuencia: 'dias', dias: [] }, L(21))).toBeNull();
    expect(siguienteEjecucion({ hora: '08:00', frecuencia: 'semanal', dias: [9] }, L(21))).toBeNull();
  });
});

function montar(ahora: { t: Date }, activo = true, extra: Partial<{ recuperar: number; tolerancia: number }> = {}) {
  const db = openDatabase(':memory:');
  const store = new TaskStore(db, () => ahora.t);
  const lanzadas: PeticionRutina[] = [];
  const plan = new PlanificadorRutinas({
    db,
    now: () => ahora.t,
    activo: () => activo,
    toleranciaMs: extra.tolerancia,
    encargarTarea: (p) => {
      lanzadas.push(p);
      return store.crearTarea({ planta: p.planta, origen: p.origen, instruccion: p.instruccion, mensajeId: p.mensajeId });
    },
  });
  db.prepare(
    "INSERT INTO rutinas (id, nombre, hora, frecuencia, dias, instruccion, planta, recuperar_perdidas, activa, siguiente, created_at, updated_at) VALUES ('r1','Resumen','08:00','diaria','[]','Resume mis tareas','piso-3',?,1,?,'t','t')",
  ).run(extra.recuperar ?? 0, L(21, 8, 0).toISOString());
  return { db, store, plan, lanzadas };
}

describe('PlanificadorRutinas', () => {
  it('desactivado no lanza nada aunque la rutina haya vencido', () => {
    const ahora = { t: L(21, 8, 1) };
    const { plan, lanzadas, store } = montar(ahora, false);
    expect(plan.tick()).toEqual({ lanzadas: [], saltadas: [] });
    expect(lanzadas).toHaveLength(0);
    expect(store.tareas()).toHaveLength(0);
  });

  it('activo lanza una tarea con origen rutina y reprograma para mañana', () => {
    const ahora = { t: L(21, 8, 1) };
    const { plan, store, db } = montar(ahora);
    expect(plan.tick().lanzadas).toEqual(['r1']);
    const t = store.tareas()[0]!;
    expect(t.origen).toBe('rutina');
    expect(t.planta).toBe('piso-3');
    expect((db.prepare("SELECT siguiente FROM rutinas WHERE id = 'r1'").get() as { siguiente: string }).siguiente).toBe(L(22, 8, 0).toISOString());
    // Otro tick en el mismo minuto no vuelve a lanzar.
    expect(plan.tick().lanzadas).toEqual([]);
  });

  it('idempotencia: la misma rutina el mismo día nunca crea una segunda tarea', () => {
    const ahora = { t: L(21, 8, 1) };
    const { plan, store, db, lanzadas } = montar(ahora);
    plan.tick();
    // Simula un reinicio que deja la rutina otra vez vencida el mismo día.
    db.prepare("UPDATE rutinas SET siguiente = ? WHERE id = 'r1'").run(L(21, 8, 0).toISOString());
    plan.tick();
    expect(lanzadas).toHaveLength(2);
    expect(lanzadas[0]!.mensajeId).toBe(`r1:${fechaLocal(L(21))}`);
    expect(lanzadas[1]!.mensajeId).toBe(lanzadas[0]!.mensajeId);
    expect(store.tareas()).toHaveLength(1);
    // Otro día, otra clave.
    ahora.t = L(22, 8, 2);
    plan.tick();
    expect(store.tareas()).toHaveLength(2);
  });

  it('las ejecuciones perdidas se saltan y se reprograma a la próxima futura', () => {
    const ahora = { t: L(24, 12, 0) }; // el servidor estuvo apagado desde el sábado
    const { plan, lanzadas, store, db } = montar(ahora);
    expect(plan.tick()).toEqual({ lanzadas: [], saltadas: ['r1'] });
    expect(lanzadas).toHaveLength(0);
    expect(store.tareas()).toHaveLength(0);
    expect((db.prepare("SELECT siguiente FROM rutinas WHERE id = 'r1'").get() as { siguiente: string }).siguiente).toBe(L(25, 8, 0).toISOString());
  });

  it('con recuperar_perdidas la rutina perdida se lanza una sola vez', () => {
    const ahora = { t: L(24, 12, 0) };
    const { plan, lanzadas } = montar(ahora, true, { recuperar: 1 });
    expect(plan.tick().lanzadas).toEqual(['r1']);
    expect(lanzadas).toHaveLength(1);
    expect(lanzadas[0]!.mensajeId).toBe(`r1:${fechaLocal(L(21))}`);
  });

  it('una rutina recién activada (sin siguiente) solo se programa', () => {
    const ahora = { t: L(21, 9, 0) };
    const { plan, db, lanzadas } = montar(ahora);
    db.prepare("UPDATE rutinas SET siguiente = NULL WHERE id = 'r1'").run();
    expect(plan.tick()).toEqual({ lanzadas: [], saltadas: [] });
    expect(lanzadas).toHaveLength(0);
    expect((db.prepare("SELECT siguiente FROM rutinas WHERE id = 'r1'").get() as { siguiente: string }).siguiente).toBe(L(22, 8, 0).toISOString());
  });
});

describe('CoordinadorPlanta2', () => {
  const nueva = { planta: PLANTA_2, origen: 'automatizada' as const, instruccion: 'Haz tres cosas', mensajeId: 'm1' };

  it('desactivado (operativa = false) no ejecuta ni toca la tarea', async () => {
    const store = new TaskStore(openDatabase(':memory:'));
    const { tarea } = store.crearTarea(nueva);
    const c = new CoordinadorPlanta2({ store, planificar: async () => [], ejecutarSubtarea: async () => 'x' });
    expect(await c.ejecutar(tarea)).toEqual({ estado: 'desactivada' });
    expect(store.tarea(tarea.id)?.estado).toBe('pendiente');
    expect(await c.reanudarPendientes()).toBe(0);
  });

  it('guarda checkpoint tras cada subtarea y reanuda sin repetir lo hecho', async () => {
    const store = new TaskStore(openDatabase(':memory:'));
    const { tarea } = store.crearTarea(nueva);
    const subs = [{ id: 'a', instruccion: 'A' }, { id: 'b', instruccion: 'B' }, { id: 'c', instruccion: 'C' }];
    const hechas: string[] = [];
    let planificadas = 0;
    let romper = true;
    const c = new CoordinadorPlanta2({
      store,
      operativa: () => true,
      planificar: async () => (planificadas++, subs),
      ejecutarSubtarea: async (_t, s) => {
        if (s.id === 'c' && romper) throw new Error('se cayó');
        hechas.push(s.id);
        return `ok-${s.id}`;
      },
    });
    expect((await c.ejecutar(tarea)).estado).toBe('fallida');
    let t = store.tarea(tarea.id)!;
    expect(t.estado).toBe('interrumpida');
    expect((t.checkpoint as { hechas: Record<string, string> }).hechas).toEqual({ a: 'ok-a', b: 'ok-b' });

    romper = false;
    expect(await c.reanudarPendientes()).toBe(1); // «al arrancar»
    t = store.tarea(tarea.id)!;
    expect(t.estado).toBe('terminada');
    expect(hechas).toEqual(['a', 'b', 'c']); // a y b no se repiten
    expect(planificadas).toBe(1); // no se vuelve a planificar
    expect(t.resumen).toContain('ok-c');
  });
});

describe('registro de plantas 2 y 3', () => {
  it('están preparadas pero no operativas, con su nombre', () => {
    const p = registroPlantas({});
    for (const n of [2, 3]) {
      const planta = p.find((x) => x.numero === n)!;
      expect(planta.preparada).toBe(true);
      expect(planta.operativa).toBe(false);
    }
    expect(p.find((x) => x.numero === 2)?.nombre).toBe('Tareas automatizadas');
    expect(p.find((x) => x.numero === 3)?.nombre).toBe('Rutinas');
  });
});
