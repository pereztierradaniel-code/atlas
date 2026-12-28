// Parte 6 de la oficina: conexión con Atlas (panel Subagentes, avisos, encargos).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AtlasPermissionRequest } from '@shared/atlas';
import type { OfficeFloorState, OfficeState, OfficeWorker, WorkerStatus } from '@shared/oficina';
import { STARTUP_TEAM } from '@shared/oficina';
import { buildAtlasSnapshot } from '../src/server/atlas';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { resumenOficina, type EngineQuery, type QueryFn } from '../src/server/engine/engine';
import { classifyTool, describeTool } from '../src/server/engine/permissions';
import { agentesDeOficina, avisosPendientes, detectarAvisos, marcarVisto, motivoAyuda, OfficeNotifier } from '../src/server/oficina/avisos';
import { defaultFloors } from '../src/server/oficina/floors';
import { Office } from '../src/server/oficina/office';

let ctx: AppContext;
beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }));
});

function worker(id: string, estado: WorkerStatus, extra: Partial<OfficeWorker> = {}): OfficeWorker {
  const cfg = STARTUP_TEAM.find((w) => w.id === id)!;
  return { id, nombre: cfg.nombre, puesto: cfg.puesto, sala: 'principal', estado, actividad: 'Buscando en webs', paso: null, desde: '2026-11-13T10:00:00Z', acciones: [], alerta: false, temporal: false, aspecto: cfg.aspecto, ...extra };
}

function piso(opts: { workers?: OfficeWorker[]; progreso?: number; tarea?: 'ideas-negocio' | null; pending?: number; demo?: boolean } = {}): OfficeFloorState {
  const pending = Array.from({ length: opts.pending ?? 0 }, (_, i) => ({ id: `p${i}`, tool: 'Bash', summary: 'x', at: '' }) as AtlasPermissionRequest);
  return {
    id: 'startup',
    numero: 1,
    nombre: 'Start Up',
    enObras: false,
    mode: 'completo',
    chat: { status: 'thinking', messages: [{ id: 'm1', from: 'atlas', text: 'Voy con el paso 2', at: '' }], pending, error: null, costUsd: 0 } as never,
    actividad: { tarea: opts.tarea === undefined ? 'ideas-negocio' : opts.tarea, fase: 'Paso 2/5', progreso: opts.progreso ?? 40, demo: !!opts.demo, workers: opts.workers ?? [worker('buscador', 'trabajando')] },
  };
}
const oficina = (f: OfficeFloorState): OfficeState => ({ floors: [f, { id: 'piso-2', numero: 2, nombre: 'Piso 2', enObras: true, mode: 'ligero', chat: null, actividad: null }] });

describe('avisos de la oficina', () => {
  it('al arrancar no avisa de nada (solo toma la referencia)', () => {
    expect(detectarAvisos(null, oficina(piso({ pending: 1 })))).toEqual([]);
  });

  it('avisa una vez cuando el piso empieza a necesitar ayuda', () => {
    const antes = oficina(piso());
    const ahora = oficina(piso({ pending: 1 }));
    expect(detectarAvisos(antes, ahora)).toEqual([{ tipo: 'ayuda', piso: 1, texto: 'Start Up necesita tu ayuda: hay un permiso esperando en el chat del piso.', demo: false }]);
    // sigue pidiendo ayuda (incluso con otro permiso más): no repite
    expect(detectarAvisos(ahora, oficina(piso({ pending: 2 })))).toEqual([]);
  });

  it('una pregunta de un trabajador también es «necesita ayuda»', () => {
    const f = piso({ workers: [worker('critico', 'ayuda')] });
    expect(motivoAyuda(f)).toBe('Crítico necesita que le contestes');
    expect(motivoAyuda(piso({ workers: [worker('clientes', 'esperando', { alerta: true })] }))).toBe('Clientes espera tu permiso');
  });

  it('avisa al terminar la tarea, solo al llegar al 100 %', () => {
    const fin = oficina(piso({ progreso: 100 }));
    expect(detectarAvisos(oficina(piso({ progreso: 80 })), fin)).toEqual([
      { tipo: 'terminado', piso: 1, texto: 'Start Up ha terminado ideas-negocio. El informe está en el archivador.', demo: false },
    ]);
    expect(detectarAvisos(fin, fin)).toEqual([]);
  });

  it('marca los avisos de la demostración', () => {
    expect(detectarAvisos(oficina(piso({ demo: true })), oficina(piso({ pending: 1, demo: true })))[0]!.demo).toBe(true);
  });

  it('el vigilante guarda los avisos para Atlas y manda por Telegram solo los reales', async () => {
    let state = oficina(piso());
    let fire = () => undefined as void;
    const source = { state: () => state, subscribe: (fn: () => void) => ((fire = fn), () => undefined) };
    const sent: string[] = [];
    new OfficeNotifier(ctx, source, async (t) => void sent.push(t));
    state = oficina(piso({ pending: 1 }));
    fire();
    state = oficina(piso({ demo: true, progreso: 100 }));
    fire();
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Start Up necesita tu ayuda: hay un permiso esperando en el chat del piso.');
    const avisos = avisosPendientes(ctx);
    expect(avisos.map((a) => a.tipo)).toEqual(['ayuda', 'terminado']);
    expect(marcarVisto(ctx, avisos[0]!.id)).toBe(true);
    expect(avisosPendientes(ctx).map((a) => a.tipo)).toEqual(['terminado']);
    expect(marcarVisto(ctx, null)).toBe(true);
    expect(avisosPendientes(ctx)).toEqual([]);
    expect(marcarVisto(ctx, '00000000-0000-0000-0000-000000000000')).toBe(false);
  });

  it('con botones de permiso en Telegram no manda además el texto sin botones', async () => {
    let state = oficina(piso());
    let fire = () => undefined as void;
    const sent: string[] = [];
    new OfficeNotifier(ctx, { state: () => state, subscribe: (fn) => ((fire = fn), () => undefined) }, async (t) => void sent.push(t), () => true);
    state = oficina(piso({ pending: 1 }));
    fire();
    await Promise.resolve();
    expect(sent).toEqual([]);
    expect(avisosPendientes(ctx).map((a) => a.tipo)).toEqual(['ayuda']);
  });

  it('los avisos viejos dejan de salir en Atlas', () => {
    let state = oficina(piso());
    let fire = () => undefined as void;
    new OfficeNotifier(ctx, { state: () => state, subscribe: (fn) => ((fire = fn), () => undefined) });
    state = oficina(piso({ pending: 1 }));
    fire();
    expect(avisosPendientes(ctx, new Date(Date.now() + 3 * 60 * 60_000))).toEqual([]);
  });
});

describe('panel Subagentes de Atlas', () => {
  it('salen los trabajadores ocupados, primero los que necesitan a Dani', () => {
    const f = piso({ workers: [worker('coordinador', 'descansando'), worker('buscador', 'trabajando'), worker('critico', 'ayuda'), worker('clientes', 'terminado')] });
    expect(agentesDeOficina(oficina(f))).toEqual([
      { id: 'oficina:startup:critico', name: 'Crítico', task: 'Start Up · Buscando en webs', piso: 1, alerta: true },
      { id: 'oficina:startup:buscador', name: 'Buscador', task: 'Start Up · Buscando en webs', piso: 1, alerta: false },
    ]);
  });

  it('la foto de Atlas incluye a la oficina y sus avisos', () => {
    const snap = buildAtlasSnapshot(ctx, ctx.now(), { state: () => oficina(piso()) });
    expect(snap.agents[0]).toMatchObject({ name: 'Buscador', piso: 1 });
    expect(snap.avisos).toEqual([]);
    expect(buildAtlasSnapshot(ctx).agents).toEqual([]);
  });
});

describe('Atlas encarga trabajo a la oficina', () => {
  function fakeClaude() {
    const sent: string[] = [];
    const fn: QueryFn = ({ prompt }) => {
      async function* run(): AsyncGenerator<SDKMessage> {
        yield { type: 'system', subtype: 'init', session_id: 's' } as unknown as SDKMessage;
        for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
          sent.push(m.message.content as string);
          yield { type: 'result', subtype: 'success', result: 'ok', session_id: 's' } as unknown as SDKMessage;
        }
      }
      const it = run();
      return { [Symbol.asyncIterator]: () => it, interrupt: async () => undefined, close: () => void it.return(undefined) } as EngineQuery;
    };
    return { fn, sent, options: [] as Options[] };
  }

  it('manda la orden al piso por número o nombre y no deja encargar a pisos en obras', async () => {
    const claude = fakeClaude();
    const o = new Office(ctx, { queryFn: claude.fn, floors: defaultFloors({ OFICINA_STARTUP_DIR: 'C:/Inv' }) });
    expect(o.encargar('Start Up', '¿qué informes hay?')).toEqual({ ok: true, piso: '1 (Investigación)' });
    await new Promise((r) => setTimeout(r, 10));
    expect(claude.sent).toEqual(['¿qué informes hay?']);
    expect(o.state().floors[0]!.chat!.messages[0]).toMatchObject({ from: 'user', source: 'atlas' });
    expect(o.encargar('2', 'hola')).toEqual({ ok: false, error: 'el piso 2 está en obras' });
    expect(o.encargar('9', 'hola')).toMatchObject({ ok: false });
    expect(o.encargar('1', '   ')).toMatchObject({ ok: false });
    o.shutdown();
  });

  it('ver la oficina pasa sin preguntar; encargar siempre pide permiso', () => {
    expect(classifyTool('mcp__atlas__oficina', {}).level).toBe('allow');
    expect(classifyTool('mcp__atlas__encargar_oficina', { piso: '1', orden: '/ideas-negocio bares' }).level).toBe('ask');
    expect(describeTool('mcp__atlas__encargar_oficina', { piso: '1', orden: '/ideas-negocio bares' })).toBe('Encargar a la oficina (piso 1): /ideas-negocio bares');
  });

  it('el resumen para Atlas dice qué hace cada piso sin historiales', () => {
    const r = JSON.parse(resumenOficina(oficina(piso({ pending: 1 }))));
    expect(r.pisos[0]).toMatchObject({ piso: 1, nombre: 'Start Up', tarea: 'ideas-negocio', progreso: 40, necesitaAyuda: 'hay un permiso esperando en el chat del piso', ultimoMensaje: 'Voy con el paso 2' });
    expect(r.pisos[1]).toEqual({ piso: 2, nombre: 'Piso 2', enObras: true });
  });
});

describe('pantalla: Atlas ↔ oficina', async () => {
  const { avisosParaDecir, oficinaHref } = await import('../src/client/pages/atlas/oficinaLink');
  const { pisoInicial } = await import('../src/client/pages/oficina/Oficina');
  const aviso = (id: string, at: string) => ({ id, tipo: 'ayuda' as const, piso: 1, texto: id, at });

  it('lee en voz alta solo los avisos nuevos, una vez, y nunca los de antes de abrir Atlas', () => {
    const dichos = new Set<string>();
    const desde = Date.parse('2026-11-13T10:00:00Z');
    const lista = [aviso('viejo', '2026-11-13T09:00:00Z'), aviso('nuevo', '2026-11-13T10:05:00Z')];
    expect(avisosParaDecir(lista, dichos, desde).map((a) => a.id)).toEqual(['nuevo']);
    expect(avisosParaDecir([...lista, aviso('otro', '2026-11-13T10:06:00Z')], dichos, desde).map((a) => a.id)).toEqual(['otro']);
  });

  it('la oficina abre en el piso pedido solo con números válidos', () => {
    expect(oficinaHref(1)).toBe('/oficina?piso=1');
    expect(oficinaHref(undefined)).toBe('/oficina');
    expect(oficinaHref(12)).toBe('/oficina');
    expect(pisoInicial('?piso=3')).toBe(3);
    expect(pisoInicial('?piso=abc')).toBe(1);
    expect(pisoInicial('')).toBe(1);
  });
});
