import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HookInput, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { preToolUseDecision, type EngineQuery, type QueryFn } from '../src/server/engine/engine';
import { classifyOfficeTool } from '../src/server/engine/permissions';
import { defaultFloors, isFullModeRequest } from '../src/server/oficina/floors';
import { Office } from '../src/server/oficina/office';

// Claude simulado: responde a cada mensaje; si se le pide, antes intenta usar una herramienta.
function fakeClaude(toolCall?: { name: string; input: Record<string, unknown> }, before: SDKMessage[] = []) {
  const calls: { options: Options }[] = [];
  let closed = 0;
  const fn: QueryFn = ({ prompt, options }) => {
    calls.push({ options });
    async function* run(): AsyncGenerator<SDKMessage> {
      yield { type: 'system', subtype: 'init', session_id: 'piso-1' } as unknown as SDKMessage;
      for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
        const text = m.message.content as string;
        let extra = '';
        for (const b of before) yield b;
        if (toolCall) {
          const r = await options.canUseTool!(toolCall.name, toolCall.input, { signal: new AbortController().signal, toolUseID: 'tu-1' } as never);
          extra = ` (${r?.behavior})`;
        }
        const reply = `ok: ${text}${extra}`;
        yield { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: reply }] } } as unknown as SDKMessage;
        yield { type: 'result', subtype: 'success', result: reply, session_id: 'piso-1', total_cost_usd: 0.01 } as unknown as SDKMessage;
      }
    }
    const it = run();
    const q: EngineQuery = {
      [Symbol.asyncIterator]: () => it,
      interrupt: async () => undefined,
      close: () => {
        closed++;
        void it.return(undefined);
      },
    };
    return q;
  };
  return { fn, calls, closedCount: () => closed };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

let ctx: AppContext;
beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }));
});

describe('pisos de la oficina', () => {
  it('empieza con 5 plantas: la 1 es Investigación, la 4 el estudio de vídeo y el resto está en obras', () => {
    const floors = defaultFloors({ OFICINA_STARTUP_DIR: 'C:/Inv' });
    expect(floors.map((f) => f.numero)).toEqual([1, 2, 3, 4, 5]);
    expect(floors[0]!).toMatchObject({ id: 'startup', nombre: 'Investigación', cwd: 'C:/Inv', enObras: false });
    expect(floors[3]!).toMatchObject({ id: 'estudio-video', nombre: 'Estudio de vídeo', enObras: false, soloChat: true });
    expect([1, 2, 4].every((i) => floors[i]!.enObras && floors[i]!.cwd === null)).toBe(true);
  });

  it('detecta las skills que encienden el piso entero', () => {
    const triggers = defaultFloors({})[0]!.triggers;
    expect(isFullModeRequest('/ideas-negocio hostelería', triggers)).toBe(true);
    expect(isFullModeRequest('usa la skill ideas-negocio con peluquerías', triggers)).toBe(true);
    expect(isFullModeRequest('/roast-room --quick', triggers)).toBe(true);
    expect(isFullModeRequest('/founder:validate-idea', triggers)).toBe(true);
    expect(isFullModeRequest('/founder-board', triggers)).toBe(true);
    expect(isFullModeRequest('qué tal va el informe de ayer', triggers)).toBe(false);
    expect(isFullModeRequest('quiero ser founder algún día', triggers)).toBe(false);
  });
});

describe('sesión de un piso', () => {
  function office(claude = fakeClaude()) {
    return new Office(ctx, { queryFn: claude.fn, floors: defaultFloors({ OFICINA_STARTUP_DIR: 'C:/Inv' }) });
  }

  it('sin skill responde en modo ligero: sin ajustes, ni plugins, en la carpeta del proyecto', async () => {
    const claude = fakeClaude();
    const o = office(claude);
    await expect(o.floor('startup')!.send('hola')).resolves.toBe('ok: hola');
    const opts = claude.calls[0]!.options;
    expect(opts.settingSources).toEqual([]);
    expect(opts.cwd).toBe('C:/Inv');
    expect(typeof opts.systemPrompt).toBe('string');
    expect(o.state().floors[0]!).toMatchObject({ mode: 'ligero', chat: { status: 'idle' } });
    expect(o.state().floors[0]!.chat!.messages[0]).toMatchObject({ from: 'user', source: 'oficina' });
  });

  it('al pedir ideas-negocio pasa a modo completo y reanuda la misma conversación', async () => {
    const claude = fakeClaude();
    const o = office(claude);
    const floor = o.floor('startup')!;
    await floor.send('hola');
    await floor.send('/ideas-negocio hostelería');
    expect(claude.closedCount()).toBe(1); // el proceso ligero se cierra
    const full = claude.calls[1]!.options;
    expect(full.settingSources).toBeUndefined(); // carga usuario, proyecto y local, como la app
    expect(full.systemPrompt).toMatchObject({ type: 'preset', preset: 'claude_code' });
    expect(full.resume).toBe('piso-1');
    expect(full.tools).toBeUndefined();
    expect(o.state().floors[0]!.mode).toBe('completo');
    // ya en modo completo, otro mensaje no reinicia nada
    await floor.send('sigue');
    expect(claude.calls).toHaveLength(2);
  });

  it('al apagarse por inactividad vuelve a modo ligero', async () => {
    const claude = fakeClaude();
    const o = office(claude);
    const floor = o.floor('startup')!;
    await floor.send('/ideas-negocio x');
    floor.shutdown();
    expect(o.state().floors[0]!.mode).toBe('ligero');
  });

  it('los pisos en obras no tienen chat', () => {
    const o = office();
    expect(o.floor('piso-2')).toBeNull();
    expect(o.state().floors[1]!).toMatchObject({ enObras: true, chat: null });
  });

  it('avisa de cada mensaje del SDK y de los cambios de estado', async () => {
    const o = office();
    const seen: string[] = [];
    let changes = 0;
    o.onSdkMessage((floorId, msg) => seen.push(`${floorId}:${msg.type}`));
    o.subscribe(() => changes++);
    await o.floor('startup')!.send('hola');
    expect(seen).toContain('startup:result');
    expect(changes).toBeGreaterThan(0);
  });

  it('en modo completo, Bash normal sale como tarjeta de permiso', async () => {
    const claude = fakeClaude({ name: 'Bash', input: { command: 'python rellenar.py' } });
    const o = office(claude);
    const floor = o.floor('startup')!;
    const reply = floor.send('/ideas-negocio x');
    await tick();
    const pending = o.state().floors[0]!.chat!.pending;
    expect(pending).toHaveLength(1);
    expect(o.state().floors[0]!.chat!.status).toBe('waiting');
    floor.answer(pending[0]!.id, true);
    await expect(reply).resolves.toBe('ok: /ideas-negocio x (allow)');
  });
});

describe('permisos de la oficina', () => {
  it('skills y subagentes pasan; secretos y borrados nunca; lo desconocido se pregunta', () => {
    expect(classifyOfficeTool('Skill', { skill: 'ideas-negocio' }).level).toBe('allow');
    expect(classifyOfficeTool('Agent', { prompt: 'x' }).level).toBe('allow');
    expect(classifyOfficeTool('WebSearch', { query: 'x' }).level).toBe('allow');
    expect(classifyOfficeTool('Read', { file_path: 'C:/x/.env' }).level).toBe('deny');
    expect(classifyOfficeTool('Bash', { command: 'rm -rf informes ' }).level).toBe('deny');
    expect(classifyOfficeTool('Bash', { command: 'python x.py' }).level).toBe('ask');
    expect(classifyOfficeTool('mcp__plugin_x__hacer', {}).level).toBe('ask');
  });

  it('una herramienta desconocida que apunta a un secreto se bloquea, no se pregunta', () => {
    expect(classifyOfficeTool('mcp__plugin_x__leer', { ruta: 'C:/Users/usuario/.ssh/id_rsa' }).level).toBe('deny');
    expect(classifyOfficeTool('mcp__plugin_x__leer', { opciones: { files: ['notas.md', 'app/.env'] } }).level).toBe('deny');
    expect(classifyOfficeTool('mcp__plugin_x__leer', { ruta: 'informes/hosteleria.md' }).level).toBe('ask');
  });

  it('el hook no estricto solo bloquea lo prohibido', () => {
    const hook = (tool_name: string, tool_input: Record<string, unknown>) =>
      preToolUseDecision({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: 'C:/Inv' } as unknown as HookInput, false);
    expect(hook('Bash', { command: 'python x.py' })).toEqual({});
    expect(hook('mcp__plugin_x__hacer', {})).toEqual({});
    expect(hook('Read', { file_path: '.env' })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
  });
});

describe('rutas de la oficina', () => {
  function app(claude = fakeClaude()) {
    const o = new Office(ctx, { queryFn: claude.fn, floors: defaultFloors({ OFICINA_STARTUP_DIR: 'C:/Inv' }) });
    return { o, app: createApp(ctx, { ai: null, office: o }) };
  }
  const json = (body: unknown) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' },
    body: JSON.stringify(body),
  });

  it('lista los pisos y acepta mensajes en el piso 1', async () => {
    const { app: a } = app();
    const list = await a.request('/api/oficina', { headers: { host: '127.0.0.1:4310' } });
    expect(list.status).toBe(200);
    const data = (await list.json()) as { floors: { id: string }[] };
    expect(data.floors).toHaveLength(5);
    const res = await a.request('/api/oficina/startup/chat', json({ text: 'hola' }));
    expect(res.status).toBe(202);
  });

  it('rechaza pisos en obras o inexistentes', async () => {
    const { app: a } = app();
    expect((await a.request('/api/oficina/piso-2/chat', json({ text: 'hola' }))).status).toBe(404);
    expect((await a.request('/api/oficina/nada/chat', json({ text: 'hola' }))).status).toBe(404);
  });
});

describe('actividad de la oficina', () => {
  const skillMsg = (skill: string, id = 'sk-1') =>
    ({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name: 'Skill', input: { skill } }] } }) as unknown as SDKMessage;
  const floors = () => defaultFloors({ OFICINA_STARTUP_DIR: 'C:/Inv' });

  it('los pisos activos traen su actividad; los pisos en obras, null', () => {
    const o = new Office(ctx, { queryFn: fakeClaude().fn, floors: floors(), recordDir: null });
    const s = o.state();
    expect(s.floors[0]!.actividad!.workers.map((w) => w.id)).toEqual(['coordinador', 'buscador', 'clientes', 'viabilidad', 'critico']);
    expect(s.floors[1]!.actividad).toBeNull();
  });

  it('los mensajes del SDK mueven a las personitas y el piso vuelve a reposo al reiniciarse', async () => {
    const o = new Office(ctx, { queryFn: fakeClaude(undefined, [skillMsg('ideas-negocio')]).fn, floors: floors(), recordDir: null });
    await o.floor('startup')!.send('/ideas-negocio peluquerías');
    const act = () => o.state().floors[0]!.actividad!;
    expect(act().tarea).toBe('ideas-negocio');
    expect(act().workers.every((w) => w.sala === 'principal')).toBe(true);
    o.floor('startup')!.reset();
    expect(act().tarea).toBeNull();
    expect(act().workers.every((w) => w.sala === 'fumadores')).toBe(true);
  });

  it('el permiso pendiente marca con «!» a quien lo pidió', async () => {
    const pedir = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'Bash', input: { command: 'python x.py' } }] } } as unknown as SDKMessage;
    const o = new Office(ctx, { queryFn: fakeClaude({ name: 'Bash', input: { command: 'python x.py' } }, [pedir]).fn, floors: floors(), recordDir: null });
    const done = o.floor('startup')!.send('/ideas-negocio x');
    await tick();
    const st = o.state().floors[0]!;
    expect(st.chat!.pending[0]!.toolUseId).toBe('tu-1');
    expect(st.actividad!.workers.find((w) => w.id === 'coordinador')).toMatchObject({ alerta: true, estado: 'ayuda' });
    o.floor('startup')!.answer(st.chat!.pending[0]!.id, false);
    await done;
    expect(o.state().floors[0]!.actividad!.workers.find((w) => w.id === 'coordinador')!.alerta).toBe(false);
  });

  it('graba los eventos del modo completo sin prompts y los reproduce como demostración', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oficina-rec-'));
    try {
      const o = new Office(ctx, { queryFn: fakeClaude(undefined, [skillMsg('ideas-negocio')]).fn, floors: floors(), recordDir: dir });
      await o.floor('startup')!.send('/ideas-negocio peluquerías secretas');
      const names = o.recordings('startup');
      expect(names).toHaveLength(1);
      const raw = readFileSync(join(dir, names[0]!), 'utf8');
      expect(raw).toContain('ideas-negocio');
      expect(raw).not.toContain('secretas');
      o.floor('startup')!.reset();
      expect(o.startDemo('startup', { grabacion: names[0], speed: 50 })).toBe(true);
      expect(o.startDemo('startup', { grabacion: '../../otro/archivo.jsonl' })).toBe(false);
      await new Promise((r) => setTimeout(r, 60));
      // Al acabar la grabación queda el estado final a la vista, pero ya no está reproduciendo.
      expect(o.state().floors[0]!.actividad).toMatchObject({ demo: false, tarea: 'ideas-negocio' });
      expect(o.stopDemo('startup')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('las rutas de demostración validan la entrada', async () => {
    const o = new Office(ctx, { queryFn: fakeClaude().fn, floors: floors(), recordDir: null });
    const a = createApp(ctx, { ai: null, office: o });
    const post = (path: string, body: unknown) =>
      a.request(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' }, body: JSON.stringify(body) });
    expect((await post('/api/oficina/startup/demo', { speed: 50 })).status).toBe(202);
    expect(o.state().floors[0]!.actividad!.demo).toBe(true);
    expect((await post('/api/oficina/startup/demo', { grabacion: '../x.jsonl' })).status).toBe(400);
    expect((await post('/api/oficina/startup/demo', { grabacion: 'no-existe.jsonl' })).status).toBe(404);
    expect((await post('/api/oficina/startup/demo/stop', {})).status).toBe(200);
    expect(o.state().floors[0]!.actividad!.demo).toBe(false);
    o.shutdown();
  });
});
