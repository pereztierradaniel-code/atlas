import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/server/db/db';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { TaskBus } from '../src/server/oficina/tareas/bus';
import { AbortadoError, CorredorOpenRouter, entornoSinClaves, type Corredor, type EntradaCorredor, type SalidaCorredor } from '../src/server/oficina/equipo/corredores';
import { configEjecutor, Ejecutor, Semaforo } from '../src/server/oficina/equipo/ejecutor';
import { tipoModelo, validarPlan, type Subtarea } from '../src/server/oficina/equipo/plan';

const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));

/** Corredor falso: cada agente termina cuando se llama a `soltar(id)` (o al momento con `auto`). */
function corredorFalso(o: { auto?: boolean; tokens?: number } = {}) {
  const enMarcha = new Map<string, { resolve: (s: SalidaCorredor) => void; e: EntradaCorredor }>();
  const llamadas: EntradaCorredor[] = [];
  let activos = 0;
  let maxActivos = 0;
  const corredor: Corredor = {
    ejecutar(e) {
      llamadas.push(e);
      activos++;
      maxActivos = Math.max(maxActivos, activos);
      const planId = e.agenteId.split(':').pop()!;
      return new Promise<SalidaCorredor>((resolve, reject) => {
        const fin = (s: SalidaCorredor) => {
          activos--;
          enMarcha.delete(planId);
          resolve(s);
        };
        e.signal.addEventListener('abort', () => {
          activos--;
          enMarcha.delete(planId);
          reject(new AbortadoError());
        });
        e.alHerramienta('WebSearch', `buscando para ${planId}`);
        enMarcha.set(planId, { resolve: fin, e });
        if (o.auto) setTimeout(() => fin({ resultado: `resultado de ${planId}`, tokensIn: o.tokens ?? 10, tokensOut: 5, coste: 0 }), 1);
      });
    },
  };
  return {
    corredor,
    llamadas,
    enMarcha,
    maxActivos: () => maxActivos,
    soltar(planId: string, resultado = `resultado de ${planId}`, tokens = 10) {
      const r = enMarcha.get(planId);
      if (!r) throw new Error(`${planId} no está en marcha`);
      r.e.alUso(tokens);
      r.resolve({ resultado, tokensIn: tokens, tokensOut: 0, coste: 0 });
    },
  };
}

function montar(opts: { tope?: number; semaforo?: Semaforo; auto?: boolean } = {}) {
  const db = openDatabase(':memory:');
  const bus = new TaskBus(new TaskStore(db));
  const falso = corredorFalso({ auto: opts.auto });
  const ejecutor = new Ejecutor({ bus, corredor: () => falso.corredor, cwd: 'C:/Inv', semaforo: opts.semaforo ?? new Semaforo(6), topeTokens: opts.tope });
  const nuevaTarea = (n = 1) => bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: `Investiga las patatas ${n}`, mensajeId: `m${n}` }).tarea;
  return { bus, falso, ejecutor, nuevaTarea };
}

const sub = (id: string, extra: Partial<Subtarea> = {}) => ({ id, rol: `Rol ${id}`, modelo: 'claude-haiku', instruccion: `Haz ${id}`, depende_de: [], herramientas: ['WebSearch'], ...extra });

describe('validación del plan', () => {
  it('rechaza más de 8 agentes, ciclos, dependencias inexistentes y modelos no permitidos', () => {
    const nueve = Array.from({ length: 9 }, (_, i) => sub(`a${i}`));
    const r9 = validarPlan(nueve);
    expect(r9.ok).toBe(false);
    if (!r9.ok) expect(r9.errores.join(' ')).toMatch(/máximo es 8/);
    expect(validarPlan(nueve.slice(0, 8)).ok).toBe(true);

    const ciclo = validarPlan([sub('a', { depende_de: ['b'] }), sub('b', { depende_de: ['a'] })]);
    expect(ciclo).toEqual({ ok: false, errores: ['las dependencias forman un ciclo'] });
    expect(validarPlan([sub('a', { depende_de: ['x'] })]).ok).toBe(false);
    expect(validarPlan([sub('a'), sub('a')]).ok).toBe(false);

    for (const modelo of ['gpt-4o', 'claude-opus-5-5', 'or:openai/gpt-4o', 'or:openrouter/auto:free', 'or:']) {
      expect(validarPlan([sub('a', { modelo })]).ok, modelo).toBe(false);
    }
    for (const modelo of ['claude-haiku', 'claude-sonnet', 'claude-opus', 'or:auto', 'or:meta-llama/llama-3.3-70b-instruct:free']) {
      expect(validarPlan([sub('a', { modelo })]).ok, modelo).toBe(true);
    }
    expect(tipoModelo('claude-sonnet')).toEqual({ tipo: 'claude', alias: 'sonnet' });
  });

  it('da un orden con las dependencias primero', () => {
    const r = validarPlan([sub('informe', { depende_de: ['a', 'b'] }), sub('a'), sub('b', { depende_de: ['a'] })]);
    expect(r.ok && r.orden).toEqual(['a', 'b', 'informe']);
  });
});

describe('ejecutor de subagentes', () => {
  it('3 agentes independientes corren a la vez y se guardan en oficina_agentes con su historial', async () => {
    const { bus, falso, ejecutor, nuevaTarea } = montar();
    const t = nuevaTarea();
    const eventos: string[] = [];
    bus.on('agente:herramienta', ({ herramienta }) => eventos.push(herramienta));
    const p = ejecutor.lanzar(t.id, [sub('a'), sub('b', { modelo: 'or:auto' }), sub('c', { modelo: 'claude-sonnet' })]);
    await tick();
    expect(falso.enMarcha.size).toBe(3);
    expect(bus.store.agentesDeTarea(t.id).map((a) => a.estado)).toEqual(['ejecutando', 'ejecutando', 'ejecutando']);
    for (const id of ['a', 'b', 'c']) falso.soltar(id);
    const r = await p;
    expect(falso.maxActivos()).toBe(3);
    expect(r.ok && r.agentes.map((a) => [a.id, a.estado, a.resultado])).toEqual([
      ['a', 'terminado', 'resultado de a'],
      ['b', 'terminado', 'resultado de b'],
      ['c', 'terminado', 'resultado de c'],
    ]);
    expect(bus.store.tarea(t.id)!.tokens).toBe(30);
    expect(eventos).toEqual(['WebSearch', 'WebSearch', 'WebSearch']);
    expect(bus.store.eventos(t.id).some((e) => e.tipo === 'herramienta:WebSearch')).toBe(true);
  });

  it('nunca pasa de 6 a la vez con 10 agentes en dos tareas (semáforo global)', async () => {
    const semaforo = new Semaforo(6);
    const { falso, ejecutor, nuevaTarea } = montar({ semaforo, auto: true });
    const t1 = nuevaTarea(1);
    const t2 = nuevaTarea(2);
    const cinco = (p: string) => Array.from({ length: 5 }, (_, i) => sub(`${p}${i}`));
    const [r1, r2] = await Promise.all([ejecutor.lanzar(t1.id, cinco('x')), ejecutor.lanzar(t2.id, cinco('y'))]);
    expect(r1.ok && r2.ok).toBe(true);
    expect(falso.llamadas).toHaveLength(10);
    expect(falso.maxActivos()).toBe(6);
    expect(semaforo.maximoObservado).toBe(6);
    expect(semaforo.activos).toBe(0);
  });

  it('un agente con depende_de queda en «esperando» hasta que termina su dependencia y recibe su resultado', async () => {
    const { bus, falso, ejecutor, nuevaTarea } = montar();
    const t = nuevaTarea();
    const p = ejecutor.lanzar(t.id, [sub('datos'), sub('informe', { depende_de: ['datos'], modelo: 'or:auto' })]);
    await tick();
    const informe = () => bus.store.agente(Ejecutor.agenteId(t.id, 'informe'))!;
    expect(informe().estado).toBe('esperando');
    expect(informe().dependeDe).toEqual([Ejecutor.agenteId(t.id, 'datos')]);
    expect(falso.enMarcha.has('informe')).toBe(false);
    falso.soltar('datos', 'el precio medio es 1,2 €/kg');
    await tick();
    expect(informe().estado).toBe('ejecutando');
    expect(falso.enMarcha.get('informe')!.e.instruccion).toContain('el precio medio es 1,2 €/kg');
    expect(falso.enMarcha.get('informe')!.e.instruccion).toContain('Investiga las patatas 1');
    falso.soltar('informe');
    const r = await p;
    expect(r.ok && r.agentes.every((a) => a.estado === 'terminado')).toBe(true);
  });

  it('si falla la dependencia, el que espera se cancela sin ejecutarse', async () => {
    const db = openDatabase(':memory:');
    const bus = new TaskBus(new TaskStore(db));
    const corredor: Corredor = { ejecutar: async () => Promise.reject(new Error('sin red')) };
    const ejecutor = new Ejecutor({ bus, corredor: () => corredor, cwd: 'C:/Inv' });
    const t = bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'x', mensajeId: 'm' }).tarea;
    const r = await ejecutor.lanzar(t.id, [sub('a'), sub('b', { depende_de: ['a'] })]);
    expect(r.ok && r.agentes.map((a) => a.estado)).toEqual(['fallido', 'cancelado']);
    expect(r.ok && r.agentes[0]!.error).toBe('sin red');
  });

  it('un plan con 9 agentes se rechaza sin crear filas', async () => {
    const { bus, falso, ejecutor, nuevaTarea } = montar();
    const t = nuevaTarea();
    const r = await ejecutor.lanzar(t.id, Array.from({ length: 9 }, (_, i) => sub(`a${i}`)));
    expect(r.ok).toBe(false);
    expect(bus.store.agentesDeTarea(t.id)).toEqual([]);
    expect(falso.llamadas).toHaveLength(0);
  });

  it('al pasar el tope de tokens corta los agentes en marcha y no lanza más', async () => {
    const { bus, falso, ejecutor, nuevaTarea } = montar({ tope: 100, semaforo: new Semaforo(2) });
    const t = nuevaTarea();
    const p = ejecutor.lanzar(t.id, [sub('a'), sub('b'), sub('c')]);
    await tick();
    expect([...falso.enMarcha.keys()]).toEqual(['a', 'b']);
    falso.enMarcha.get('a')!.e.alUso(150); // b sigue en marcha: se aborta
    const r = await p;
    expect(r.ok && r.cortado).toMatch(/tope de tokens/);
    expect(r.ok && r.agentes.map((a) => a.estado)).toEqual(['cancelado', 'cancelado', 'cancelado']);
    expect(falso.llamadas.map((l) => l.agenteId.split(':').pop())).toEqual(['a', 'b']);
    expect(bus.store.tarea(t.id)!.tokens).toBe(150);
    const otra = await ejecutor.lanzar(t.id, [sub('d')]);
    expect(otra.ok).toBe(false);
  });

  it('pedir_revision relanza solo ese agente, con sus indicaciones, y como mucho 2 veces', async () => {
    const { bus, falso, ejecutor, nuevaTarea } = montar({ auto: true });
    const t = nuevaTarea();
    await ejecutor.lanzar(t.id, [sub('a'), sub('b')]);
    expect(falso.llamadas).toHaveLength(2);
    const r1 = await ejecutor.revisar(t.id, 'b', 'Añade la fuente del dato de exportaciones');
    expect(r1.ok && r1.agentes.map((a) => [a.id, a.estado, a.revisiones])).toEqual([['b', 'terminado', 1]]);
    expect(falso.llamadas).toHaveLength(3);
    expect(falso.llamadas[2]!.agenteId).toBe(Ejecutor.agenteId(t.id, 'b'));
    expect(falso.llamadas[2]!.instruccion).toContain('Añade la fuente del dato de exportaciones');
    expect(falso.llamadas[2]!.instruccion).toContain('resultado de b');
    expect(bus.store.agente(Ejecutor.agenteId(t.id, 'a'))!.revisiones).toBe(0);
    expect((await ejecutor.revisar(t.id, Ejecutor.agenteId(t.id, 'b'), 'otra')).ok).toBe(true);
    const r3 = await ejecutor.revisar(t.id, 'b', 'y otra más');
    expect(r3.ok).toBe(false);
    expect(falso.llamadas).toHaveLength(4);
  });

  it('los límites del entorno pueden bajar, pero nunca pasar de 6 en paralelo ni de 8 agentes', () => {
    expect(configEjecutor({ OFICINA_MAX_PARALELO: '50', OFICINA_MAX_AGENTES_TAREA: '20' })).toMatchObject({ maxParalelo: 6, maxAgentes: 8 });
    expect(configEjecutor({ OFICINA_MAX_PARALELO: '2', OFICINA_MAX_AGENTES_TAREA: '3' })).toMatchObject({ maxParalelo: 2, maxAgentes: 3 });
  });

  it('los subagentes no reciben claves ni secretos del servidor', () => {
    const env = entornoSinClaves({ PATH: 'x', OPENROUTER_API_KEY: 's', ANTHROPIC_API_KEY: 's', TELEGRAM_BOT_TOKEN: 's', DB_PASSWORD: 's', CLAUDE_CODE_OAUTH_TOKEN: 'c', USERPROFILE: 'u' });
    expect(env).toEqual({ PATH: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'c', USERPROFILE: 'u' });
  });

  it('al cortar un agente de OpenRouter, su hueco no se libera hasta que acaba la petición', async () => {
    let terminarPeticion: () => void = () => undefined;
    const fuente = {
      chat: () => new Promise<never>((_, rej) => (terminarPeticion = () => rej(new Error('cortada')))),
      rotador: { ejecutar: async <T,>(fn: (m: string, r: number) => Promise<T>) => ({ modelo: 'x:free', valor: await fn('x:free', 1000) }) },
    };
    const corredor = new CorredorOpenRouter(fuente);
    const ctrl = new AbortController();
    let acabado = false;
    const p = corredor
      .ejecutar({ agenteId: 't:a', modelo: 'or:auto', rol: 'R', instruccion: 'i', herramientas: [], cwd: '.', signal: ctrl.signal, alHerramienta: () => undefined, alUso: () => undefined })
      .catch((e) => e)
      .finally(() => (acabado = true));
    ctrl.abort();
    await tick(10);
    expect(acabado).toBe(false);
    terminarPeticion();
    expect(await p).toBeInstanceOf(AbortadoError);
  });

  it('repetir el mismo plan reutiliza los agentes terminados', async () => {
    const { falso, ejecutor, nuevaTarea } = montar({ auto: true });
    const t = nuevaTarea();
    await ejecutor.lanzar(t.id, [sub('a'), sub('b')]);
    const r = await ejecutor.lanzar(t.id, [sub('a'), sub('b', { instruccion: 'Haz b mejor' })]);
    expect(falso.llamadas.map((l) => l.agenteId.split(':').pop())).toEqual(['a', 'b', 'b']);
    expect(r.ok && r.agentes.every((a) => a.estado === 'terminado')).toBe(true);
  });
});
