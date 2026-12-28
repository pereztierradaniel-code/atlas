import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import type { EngineQuery, QueryFn } from '../src/server/engine/engine';
import { guardarEntrega, slug } from '../src/server/oficina/equipo/coordinador';
import type { Corredor } from '../src/server/oficina/equipo/corredores';
import { Ejecutor } from '../src/server/oficina/equipo/ejecutor';
import { mensajeNoDisponible, modeloCoincide, pareceModeloNoDisponible, verificarModelo } from '../src/server/oficina/equipo/verificar-modelo';
import { defaultFloors } from '../src/server/oficina/floors';
import { Office } from '../src/server/oficina/office';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { TaskBus } from '../src/server/oficina/tareas/bus';
import { MOTIVO_INTERRUPCION, recuperarTareas } from '../src/server/oficina/tareas/recuperacion';
import { oficinaTareasRoutes } from '../src/server/routes/oficina-tareas';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond: () => boolean, ms = 2000) {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición');
    await tick();
  }
}

type Herramienta = { handler: (args: unknown, extra: unknown) => Promise<{ content: { text: string }[] }> };
const herramienta = (options: Options, nombre: string): Herramienta =>
  ((options.mcpServers!.oficina as unknown as { instance: { _registeredTools: Record<string, Herramienta> } }).instance._registeredTools[nombre])!;

/**
 * Coordinador simulado: al recibir la tarea, `guion` decide qué hace con las herramientas del MCP `oficina`.
 * `modeloInit` es el modelo que anuncia el init del SDK.
 */
function coordinadorFalso(guion: (options: Options) => Promise<void>, modeloInit?: string) {
  const llamadas: Options[] = [];
  const fn: QueryFn = ({ prompt, options }) => {
    llamadas.push(options);
    const iter = (async function* (): AsyncGenerator<SDKMessage> {
      yield { type: 'system', subtype: 'init', session_id: 's1', model: modeloInit ?? options.model ?? 'claude-haiku-5-5' } as unknown as SDKMessage;
      for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
        void m;
        yield { type: 'assistant', parent_tool_use_id: null, message: { id: 'msg-1', content: [{ type: 'text', text: 'Planifico.' }], usage: { input_tokens: 100, output_tokens: 20 } } } as unknown as SDKMessage;
        await guion(options);
        yield { type: 'result', subtype: 'success', result: 'Hecho', session_id: 's1', total_cost_usd: 0 } as unknown as SDKMessage;
      }
    })();
    const q: EngineQuery = { [Symbol.asyncIterator]: () => iter, interrupt: async () => undefined, close: () => void iter.return(undefined) };
    return q;
  };
  return { fn, llamadas };
}

const corredorRapido = (cuenta: { n: number }): Corredor => ({
  ejecutar: async (e) => {
    cuenta.n++;
    await tick(2);
    return { resultado: `datos de ${e.rol}`, tokensIn: 50, tokensOut: 10, coste: 0, modeloUsado: e.modelo };
  },
});

let dir: string;
let ctx: AppContext;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'coord-'));
  mkdirSync(join(dir, 'vault'));
  mkdirSync(join(dir, 'inv'));
  ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: join(dir, 'vault') }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const plan = [
  { id: 'mercado', rol: 'Analista de mercado', modelo: 'claude-haiku', instruccion: 'Precios y volumen', herramientas: ['WebSearch'] },
  { id: 'informe', rol: 'Redactor', modelo: 'or:auto', instruccion: 'Redacta', depende_de: ['mercado'] },
];

function oficina(fn: QueryFn, cuenta = { n: 0 }) {
  return new Office(ctx, { queryFn: fn, floors: defaultFloors({ OFICINA_STARTUP_DIR: join(dir, 'inv') }), recordDir: null, corredores: { claude: corredorRapido(cuenta), openrouter: corredorRapido(cuenta) } });
}

const peticion = { planta: 'investigación', origen: 'atlas' as const, instruccion: 'Investiga el mercado actual de las patatas y me realice un informe', mensajeId: 'm-1' };

describe('modo coordinador del piso de Investigación', () => {
  it('encargarTarea crea la tarea, arranca el coordinador con Opus y su MCP, lanza el equipo y entrega la nota', async () => {
    const cuenta = { n: 0 };
    const claude = coordinadorFalso(async (options) => {
      const r = JSON.parse((await herramienta(options, 'lanzar_equipo').handler({ subtareas: plan }, {})).content[0]!.text);
      expect(r.ok).toBe(true);
      await herramienta(options, 'entregar_resultado').handler({ titulo: 'Mercado de las patatas', resumen: 'Precios estables.', contenido: '## Informe\nTodo bien.', formato: 'md' }, {});
    });
    const o = oficina(claude.fn, cuenta);
    const terminadas: string[] = [];
    o.bus.on('tarea:terminada', ({ tarea }) => terminadas.push(tarea.id));
    const r = o.encargarTarea(peticion);
    expect(r.ok && r.nueva).toBe(true);
    if (!r.ok) return;
    expect(o.state().floors[0]!.mode).toBe('coordinador');
    await hasta(() => terminadas.length === 1);

    const opt = claude.llamadas[0]!;
    expect(opt.model).toBe('claude-opus-5-5');
    expect(opt.settingSources).toBeUndefined(); // usuario + proyecto + local: tiene las skills
    expect(opt.disallowedTools).toEqual(expect.arrayContaining(['Agent', 'Task']));
    expect(Object.keys(opt.mcpServers ?? {})).toContain('oficina');

    const t = o.bus.store.tarea(r.tareaId)!;
    expect(t).toMatchObject({ estado: 'terminada', resumen: 'Precios estables.', modeloCoordinador: 'claude-opus-5-5' });
    expect(t.nota).toMatch(/^Investigaciones\/\d{4}-\d{2}-\d{2}-mercado-de-las-patatas\.md$/);
    expect(readFileSync(join(dir, 'vault', t.nota!), 'utf8')).toContain('## Informe');
    expect(t.tokens).toBe(120 + 2 * 60); // coordinador + 2 agentes
    expect(cuenta.n).toBe(2);
    expect(o.bus.store.agentesDeTarea(t.id).map((a) => a.estado)).toEqual(['terminado', 'terminado']);
    await hasta(() => o.state().floors[0]!.mode === 'ligero');

    // La misma clave anti-duplicados no crea otra tarea ni vuelve a lanzar nada.
    const otra = o.encargarTarea(peticion);
    expect(otra.ok && otra.tareaId === r.tareaId && !otra.nueva).toBe(true);
    expect(claude.llamadas).toHaveLength(1);
  });

  it('si el SDK no arranca con el modelo pedido, la tarea falla con el error visible (sin sustituir)', async () => {
    const claude = coordinadorFalso(async () => undefined, 'claude-sonnet-5-5');
    const o = oficina(claude.fn);
    const r = o.encargarTarea(peticion);
    if (!r.ok) throw new Error(r.error);
    await hasta(() => o.bus.store.tarea(r.tareaId)!.estado === 'fallida');
    expect(o.bus.store.tarea(r.tareaId)!.error).toBe('Claude Opus 5.5 no está disponible en tu suscripción');
  });

  it('si el coordinador acaba sin entregar, la tarea falla', async () => {
    const o = oficina(coordinadorFalso(async () => undefined).fn);
    const r = o.encargarTarea(peticion);
    if (!r.ok) throw new Error(r.error);
    await hasta(() => o.bus.store.tarea(r.tareaId)!.estado === 'fallida');
    expect(o.bus.store.tarea(r.tareaId)!.error).toBe('El coordinador terminó sin entregar el resultado');
  });

  it('una instrucción que activa una skill va en modo completo, no en coordinador', async () => {
    const claude = coordinadorFalso(async () => undefined);
    const o = oficina(claude.fn);
    const r = o.encargarTarea({ ...peticion, instruccion: '/ideas-negocio patatas' });
    if (!r.ok) throw new Error(r.error);
    expect(o.state().floors[0]!.mode).toBe('completo');
    await hasta(() => o.bus.store.tarea(r.tareaId)!.estado === 'terminada');
    expect(claude.llamadas[0]!.mcpServers?.oficina).toBeUndefined();
  });

  it('las plantas 2 y 3 aún no están operativas y una segunda tarea espera en cola', async () => {
    let soltar: () => void = () => undefined;
    const claude = coordinadorFalso((options) => new Promise<void>((res) => {
      soltar = () => void herramienta(options, 'entregar_resultado').handler({ titulo: 'T', resumen: 'R', contenido: 'C', formato: 'md' }, {}).then(() => res());
    }));
    const o = oficina(claude.fn);
    expect(o.encargarTarea({ ...peticion, planta: 'piso 2' })).toEqual({ ok: false, error: 'la planta Tareas automatizadas aún no está operativa' });
    const a = o.encargarTarea(peticion);
    const b = o.encargarTarea({ ...peticion, mensajeId: 'm-2' });
    if (!a.ok || !b.ok) throw new Error('no se creó');
    expect(b.estado).toBe('pendiente');
    await tick(20);
    soltar();
    await hasta(() => o.bus.store.tarea(b.tareaId)!.estado === 'ejecutando');
    expect(o.bus.store.tarea(a.tareaId)!.estado).toBe('terminada');
  });

  it('apagar el servidor a mitad deja la tarea interrumpida y cancelar la corta', async () => {
    const o = oficina(coordinadorFalso(() => new Promise<void>(() => undefined)).fn);
    const r = o.encargarTarea(peticion);
    if (!r.ok) throw new Error(r.error);
    await tick(20);
    o.shutdown();
    expect(o.bus.store.tarea(r.tareaId)!.estado).toBe('interrumpida');

    const o2 = oficina(coordinadorFalso(() => new Promise<void>(() => undefined)).fn);
    const r2 = o2.encargarTarea({ ...peticion, mensajeId: 'm-9' });
    if (!r2.ok) throw new Error(r2.error);
    await tick(20);
    expect(await o2.cancelarTarea(r2.tareaId)).toEqual({ ok: true });
    expect(o2.bus.store.tarea(r2.tareaId)!.estado).toBe('cancelada');
  });
});

describe('recuperación y reanudación', () => {
  it('al reiniciar, una tarea «ejecutando» pasa a «interrumpida» y reanudar no repite los agentes terminados', async () => {
    const dbPath = join(dir, 'os.db');
    const ctx1 = createContext(loadConfig({ databasePath: dbPath, vaultPath: join(dir, 'vault') }));
    const bus1 = new TaskBus(new TaskStore(ctx1.db));
    const t = bus1.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Patatas', mensajeId: 'm' }).tarea;
    bus1.estadoTarea(t.id, 'ejecutando');
    bus1.store.actualizarTarea(t.id, { checkpoint: { plan } });
    bus1.crearAgente({ id: Ejecutor.agenteId(t.id, 'mercado'), tareaId: t.id, rol: 'Analista de mercado', modelo: 'claude-haiku', instruccion: 'Precios y volumen' });
    bus1.estadoAgente(Ejecutor.agenteId(t.id, 'mercado'), 'terminado', { resultado: 'precio 1,2 €/kg' });
    bus1.crearAgente({ id: Ejecutor.agenteId(t.id, 'informe'), tareaId: t.id, rol: 'Redactor', modelo: 'or:auto', instruccion: 'Redacta', estado: 'ejecutando' });
    ctx1.db.close();

    // «Reinicio»: contexto nuevo con la misma base de datos.
    const ctx2 = createContext(loadConfig({ databasePath: dbPath, vaultPath: join(dir, 'vault') }));
    const bus2 = new TaskBus(new TaskStore(ctx2.db));
    const rec = recuperarTareas(bus2, [{ id: 'startup', operativa: true, reanudarAuto: false }]);
    expect(rec).toEqual({ interrumpidas: [t.id], reanudarAuto: [], agentes: [Ejecutor.agenteId(t.id, 'informe')] });
    expect(bus2.store.tarea(t.id)).toMatchObject({ estado: 'interrumpida', error: MOTIVO_INTERRUPCION });
    expect(bus2.store.agente(Ejecutor.agenteId(t.id, 'mercado'))!.resultado).toBe('precio 1,2 €/kg');

    const ejecutados: string[] = [];
    const corredor: Corredor = { ejecutar: async (e) => (ejecutados.push(e.agenteId), { resultado: 'informe', tokensIn: 1, tokensOut: 1, coste: 0 }) };
    const ejecutor = new Ejecutor({ bus: bus2, corredor: () => corredor, cwd: dir });
    bus2.estadoTarea(t.id, 'ejecutando');
    const r = await ejecutor.lanzar(t.id, plan);
    expect(ejecutados).toEqual([Ejecutor.agenteId(t.id, 'informe')]);
    expect(r.ok && r.agentes.map((a) => a.estado)).toEqual(['terminado', 'terminado']);
    ctx2.db.close();
  });

  it('Office.reanudarTarea pasa la tarea por la cola y el coordinador recibe el plan anterior', async () => {
    const prompts: string[] = [];
    const fn: QueryFn = ({ prompt, options }) => {
      const iter = (async function* (): AsyncGenerator<SDKMessage> {
        yield { type: 'system', subtype: 'init', session_id: 's', model: options.model } as unknown as SDKMessage;
        for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
          prompts.push(m.message.content as string);
          await herramienta(options, 'entregar_resultado').handler({ titulo: 'T', resumen: 'R', contenido: 'C', formato: 'md' }, {});
          yield { type: 'result', subtype: 'success', result: 'ok', session_id: 's' } as unknown as SDKMessage;
        }
      })();
      return { [Symbol.asyncIterator]: () => iter, interrupt: async () => undefined, close: () => void iter.return(undefined) };
    };
    const o = oficina(fn);
    const t = o.bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Patatas', mensajeId: 'm' }).tarea;
    o.bus.estadoTarea(t.id, 'interrumpida');
    o.bus.store.actualizarTarea(t.id, { checkpoint: { plan } });
    expect(o.reanudarTarea(t.id)).toEqual({ ok: true, estado: 'ejecutando' });
    await hasta(() => o.bus.store.tarea(t.id)!.estado === 'terminada');
    expect(prompts[0]).toContain('se interrumpió');
    expect(prompts[0]).toContain('"id":"mercado"');
    expect(o.reanudarTarea(t.id).ok).toBe(false);
  });
});

describe('entrega y verificación del modelo', () => {
  it('guarda la nota sin pisar otra con el mismo nombre y la web dentro de informes/', () => {
    const tarea = { id: 't1', instruccion: 'Patatas' } as never;
    const d = { vaultPath: join(dir, 'vault'), cwdPlanta: join(dir, 'inv'), fecha: () => '2026-11-21' };
    expect(slug('  Mercado de las Patatas: ¿2026?  ')).toBe('mercado-de-las-patatas-2026');
    const a = guardarEntrega({ titulo: 'Patatas', resumen: 'r', contenido: 'c', formato: 'md' }, tarea, d);
    const b = guardarEntrega({ titulo: 'Patatas', resumen: 'r', contenido: '<h1>Hola</h1>', formato: 'html' }, tarea, d);
    expect(a).toEqual({ nota: 'Investigaciones/2026-11-21-patatas.md', web: null });
    expect(b).toEqual({ nota: 'Investigaciones/2026-11-21-patatas-2.md', web: 'informes/patatas/index.html' });
    expect(readFileSync(join(dir, 'inv', 'informes', 'patatas', 'index.html'), 'utf8')).toBe('<h1>Hola</h1>');
  });

  it('la entrega añade su línea al índice y guarda el material de cada agente enlazado con la nota', () => {
    mkdirSync(join(dir, 'vault', 'Investigaciones'), { recursive: true });
    writeFileSync(join(dir, 'vault', 'Investigaciones', 'README.md'), '# Investigaciones\n\n- 2026-11-10 · [[Vieja]] — algo\n\n## Informes junto a su proyecto\n- otro\n', 'utf8');
    const tarea = { id: 't9', instruccion: 'Patatas' } as never;
    const d = { vaultPath: join(dir, 'vault'), cwdPlanta: join(dir, 'inv'), fecha: () => '2026-12-09' };
    const r = guardarEntrega(
      { titulo: 'Patatas', resumen: 'Gana la patata.\nSegunda frase.', contenido: 'cuerpo', formato: 'md' },
      tarea,
      d,
      [
        { rol: 'Analista de mercado', modelo: 'claude-haiku', resultado: 'datos A' },
        { rol: 'Analista de mercado', modelo: 'claude-sonnet', resultado: 'datos B' },
      ],
    );
    const nota = readFileSync(join(dir, 'vault', r.nota), 'utf8');
    expect(nota).toContain('## Material de apoyo');
    expect(nota).toContain('[[Investigaciones/Material/2026-12-09-patatas/analista-de-mercado|Analista de mercado]]');
    expect(nota).toContain('analista-de-mercado-2|Analista de mercado]]');
    const apoyo = readFileSync(join(dir, 'vault', 'Investigaciones', 'Material', '2026-12-09-patatas', 'analista-de-mercado-2.md'), 'utf8');
    expect(apoyo).toContain('datos B');
    expect(apoyo).toContain('[[Investigaciones/2026-12-09-patatas]]');
    const indice = readFileSync(join(dir, 'vault', 'Investigaciones', 'README.md'), 'utf8').split('\n');
    expect(indice.indexOf('## Informes junto a su proyecto')).toBeGreaterThan(indice.findIndex((l) => l.includes('[[2026-12-09-patatas]]')));
    expect(indice.find((l) => l.includes('[[2026-12-09-patatas]]'))).toBe('- 2026-12-09 · [[2026-12-09-patatas]] — Gana la patata. Segunda frase.');
    expect(indice.filter((l) => l.includes('Vieja'))).toHaveLength(1);
  });

  it('sin índice en el cerebro la entrega sigue funcionando', () => {
    const r = guardarEntrega({ titulo: 'Sin índice', resumen: 'r', contenido: 'c', formato: 'md' }, { id: 't8', instruccion: 'x' } as never, { vaultPath: join(dir, 'vault'), cwdPlanta: join(dir, 'inv'), fecha: () => '2026-12-09' });
    expect(readFileSync(join(dir, 'vault', r.nota), 'utf8')).toContain('# Sin índice');
  });

  it('reconoce el modelo del init y da el mensaje de no disponible', async () => {
    expect(modeloCoincide('claude-opus-5-5', 'claude-opus-5-5')).toBe(true);
    expect(modeloCoincide('claude-opus-5-5', 'claude-opus-5-5[1m]')).toBe(true);
    expect(modeloCoincide('claude-opus-5-5', 'claude-sonnet-5-5')).toBe(false);
    expect(modeloCoincide('claude-opus-5-5', undefined)).toBe(false);
    expect(mensajeNoDisponible('claude-opus-5-5')).toBe('Claude Opus 5.5 no está disponible en tu suscripción');
    expect(pareceModeloNoDisponible('API Error: 404 {"type":"not_found_error","message":"model: claude-opus-5-5"}')).toBe(true);
    expect(pareceModeloNoDisponible('Network timeout')).toBe(false);

    const falso = (model: string) => () => {
      const iter = (async function* () {
        yield { type: 'system', subtype: 'init', model } as unknown as SDKMessage;
        yield { type: 'result', subtype: 'success', is_error: false, result: 'listo' } as unknown as SDKMessage;
      })();
      return Object.assign(iter, { close: () => undefined });
    };
    expect(await verificarModelo('claude-opus-5-5', { queryFn: falso('claude-opus-5-5') })).toEqual({ ok: true, modelo: 'claude-opus-5-5' });
    const no = await verificarModelo('claude-opus-5-5', { queryFn: falso('claude-sonnet-5-5') });
    expect(no.ok).toBe(false);
    expect(!no.ok && no.error).toMatch(/^Claude Opus 5\.5 no está disponible en tu suscripción/);
  });
});

describe('rutas de tareas', () => {
  it('lista, detalle, agente con historial y documento con CSP; no sirve fuera de informes/', async () => {
    const bus = new TaskBus(new TaskStore(ctx.db));
    const t = bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Patatas', mensajeId: 'm' }).tarea;
    bus.crearAgente({ id: `${t.id}:a`, tareaId: t.id, rol: 'R', modelo: 'claude-haiku', instruccion: 'x' });
    bus.herramientaAgente(`${t.id}:a`, 'WebSearch', 'patatas precio');
    mkdirSync(join(dir, 'inv', 'informes', 'p'), { recursive: true });
    writeFileSync(join(dir, 'inv', 'informes', 'p', 'index.html'), '<h1>Informe</h1>');
    bus.store.actualizarTarea(t.id, { web: 'informes/p/index.html' });
    const app = oficinaTareasRoutes({
      bus,
      reanudarTarea: () => ({ ok: false, error: 'no' }),
      cancelarTarea: async () => ({ ok: true }),
      carpetaPlanta: () => join(dir, 'inv'),
    });
    expect((await (await app.request('/oficina/tareas')).json()).tareas).toHaveLength(1);
    const det = await (await app.request(`/oficina/tareas/${t.id}`)).json();
    expect(det.agentes).toHaveLength(1);
    const ag = await (await app.request(`/oficina/agentes/${t.id}:a`)).json();
    expect(ag.eventos.map((e: { tipo: string }) => e.tipo)).toEqual(['estado:pendiente', 'herramienta:WebSearch']);
    const doc = await app.request(`/oficina/documentos/${t.id}`);
    expect(doc.status).toBe(200);
    expect(doc.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await doc.text()).toBe('<h1>Informe</h1>');

    writeFileSync(join(dir, 'inv', 'index.html'), 'fuera');
    bus.store.actualizarTarea(t.id, { web: 'informes/../index.html' });
    expect((await app.request(`/oficina/documentos/${t.id}`)).status).not.toBe(200);
    expect(existsSync(join(dir, 'inv', 'index.html'))).toBe(true);
  });
});

describe('conexión del bus con las personitas', () => {
  it('conectar el mismo bus otra vez no duplica las suscripciones', () => {
    const avisos = (extra: number) => {
      const o = oficina(coordinadorFalso(async () => undefined).fn);
      for (let i = 0; i < extra; i++) o.conectarBus(o.bus);
      let n = 0;
      o.subscribe(() => n++);
      o.bus.crearTarea({ planta: 'startup', origen: 'chat', instruccion: 'prueba', mensajeId: `m-${extra}` });
      return n;
    };
    const base = avisos(0);
    expect(base).toBeGreaterThan(0);
    expect(avisos(2)).toBe(base);
  });
});
