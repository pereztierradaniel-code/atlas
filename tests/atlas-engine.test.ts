import { beforeEach, describe, expect, it } from 'vitest';
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { AtlasEngine, EngineBusyError, preToolUseDecision, type EngineQuery, type QueryFn } from '../src/server/engine/engine';

// Claude simulado: por cada mensaje de Dani llama (si se le pide) a una herramienta y responde.
interface Script {
  tool?: { name: string; input: Record<string, unknown> };
  reply: (text: string, toolResult?: string) => string;
}

function fakeClaude(script: Script) {
  const calls: { options: Options }[] = [];
  let closed = 0;
  const fn: QueryFn = ({ prompt, options }) => {
    calls.push({ options });
    let interrupted = false;
    async function* run(): AsyncGenerator<SDKMessage> {
      yield { type: 'system', subtype: 'init', session_id: 'sesion-1' } as unknown as SDKMessage;
      for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
        const text = m.message.content as string;
        let toolResult: string | undefined;
        if (script.tool) {
          const r = await options.canUseTool!(script.tool.name, script.tool.input, { signal: new AbortController().signal } as never);
          toolResult = r?.behavior;
        }
        if (interrupted) {
          interrupted = false;
          yield { type: 'result', subtype: 'error_during_execution', session_id: 'sesion-1', total_cost_usd: 0.01 } as unknown as SDKMessage;
          continue;
        }
        const reply = script.reply(text, toolResult);
        yield { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: reply }] } } as unknown as SDKMessage;
        yield { type: 'result', subtype: 'success', result: reply, session_id: 'sesion-1', total_cost_usd: 0.02 } as unknown as SDKMessage;
      }
    }
    const it = run();
    const q: EngineQuery = {
      [Symbol.asyncIterator]: () => it,
      interrupt: async () => {
        interrupted = true;
      },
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

describe('motor de Atlas', () => {
  it('responde, guarda la sesión y el historial', async () => {
    const claude = fakeClaude({ reply: (t) => `Hola, has dicho: ${t}` });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    expect(engine.state().status).toBe('off');
    await expect(engine.send('  qué tengo hoy  ')).resolves.toBe('Hola, has dicho: qué tengo hoy');
    const s = engine.state();
    expect(s.status).toBe('idle');
    expect(s.messages.map((m) => [m.from, m.text])).toEqual([
      ['user', 'qué tengo hoy'],
      ['atlas', 'Hola, has dicho: qué tengo hoy'],
    ]);
    expect(s.costUsd).toBe(0.02);
    expect(ctx.kv.get('atlasEngineSession')).toBe('sesion-1');
    // El historial sobrevive a un reinicio del servidor.
    expect(new AtlasEngine(ctx, { queryFn: claude.fn }).state().messages).toHaveLength(2);
    engine.shutdown();
  });

  it('mantiene un solo proceso entre mensajes (sin coste de arranque)', async () => {
    const claude = fakeClaude({ reply: () => 'ok' });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    await engine.send('uno');
    await engine.send('dos');
    expect(claude.calls).toHaveLength(1);
    engine.shutdown();
  });

  it('arranca ligero, sin clave de API y reanudando la sesión guardada', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-no-debe-pasar';
    ctx.kv.set('atlasEngineSession', 'sesion-anterior');
    const claude = fakeClaude({ reply: () => 'ok' });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    await engine.send('hola');
    const o = claude.calls[0]!.options;
    expect(o.resume).toBe('sesion-anterior');
    expect(o.settingSources).toEqual([]);
    expect(o.strictMcpConfig).toBe(true);
    expect(o.env?.ANTHROPIC_API_KEY).toBeUndefined();
    expect(o.cwd).toBe(ctx.config.vaultPath);
    delete process.env.ANTHROPIC_API_KEY;
    engine.shutdown();
  });

  it('rechaza un segundo mensaje mientras piensa', async () => {
    const claude = fakeClaude({ tool: { name: 'Bash', input: { command: 'npm test' } }, reply: () => 'ok' });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    const first = engine.send('uno');
    await tick();
    expect(engine.busy).toBe(true);
    await expect(engine.send('dos')).rejects.toBeInstanceOf(EngineBusyError);
    engine.answer(engine.state().pending[0]!.id, true);
    await first;
    engine.shutdown();
  });

  it('pide permiso y respeta la respuesta de Dani', async () => {
    const claude = fakeClaude({ tool: { name: 'Write', input: { file_path: 'nota.md', content: 'x' } }, reply: (_t, r) => `resultado: ${r}` });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    const reply = engine.send('crea una nota');
    await tick();
    const s = engine.state();
    expect(s.status).toBe('waiting');
    expect(s.pending).toEqual([expect.objectContaining({ tool: 'Write', summary: 'Crear o sobrescribir nota.md' })]);
    expect(engine.answer('no-existe', true)).toBe(false);
    expect(engine.answer(s.pending[0]!.id, false)).toBe(true);
    await expect(reply).resolves.toBe('resultado: deny');
    expect(engine.state().pending).toEqual([]);
    expect(engine.state().messages.some((m) => m.from === 'tool' && m.text.startsWith('Denegado'))).toBe(true);
    engine.shutdown();
  });

  it('deniega un permiso si nadie contesta a tiempo', async () => {
    const claude = fakeClaude({ tool: { name: 'Bash', input: { command: 'dir' } }, reply: (_t, r) => r! });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn, permissionTimeoutMs: 20 });
    await expect(engine.send('lista')).resolves.toBe('deny');
    engine.shutdown();
  });

  it('lee sin preguntar y bloquea lo prohibido sin preguntar', async () => {
    const lee = fakeClaude({ tool: { name: 'Read', input: { file_path: 'Indice.md' } }, reply: (_t, r) => r! });
    const e1 = new AtlasEngine(ctx, { queryFn: lee.fn });
    await expect(e1.send('lee')).resolves.toBe('allow');
    e1.shutdown();
    const borra = fakeClaude({ tool: { name: 'Bash', input: { command: 'rm -rf /' } }, reply: (_t, r) => r! });
    const e2 = new AtlasEngine(ctx, { queryFn: borra.fn });
    await expect(e2.send('borra')).resolves.toBe('deny');
    e2.shutdown();
  });

  it('nueva conversación: cierra el proceso y borra sesión e historial', async () => {
    const claude = fakeClaude({ reply: () => 'ok' });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    await engine.send('hola');
    engine.reset();
    expect(claude.closedCount()).toBe(1);
    expect(engine.state()).toMatchObject({ status: 'off', messages: [], costUsd: 0 });
    expect(ctx.kv.get('atlasEngineSession')).toBeUndefined();
  });

  it('se apaga solo tras un rato sin uso y vuelve a arrancar al escribir', async () => {
    const claude = fakeClaude({ reply: () => 'ok' });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn, idleMs: 10 });
    await engine.send('uno');
    await new Promise((r) => setTimeout(r, 40));
    expect(engine.state().status).toBe('off');
    await engine.send('dos');
    expect(claude.calls).toHaveLength(2);
    expect(claude.calls[1]!.options.resume).toBe('sesion-1');
    engine.shutdown();
  });

  it('avisa si el motor falla', async () => {
    const broken: QueryFn = () => {
      const it = (async function* (): AsyncGenerator<SDKMessage> {
        throw new Error('no hay sesión de Claude Code');
      })();
      return { [Symbol.asyncIterator]: () => it, interrupt: async () => undefined, close: () => undefined };
    };
    const engine = new AtlasEngine(ctx, { queryFn: broken });
    await expect(engine.send('hola')).rejects.toThrow(/no hay sesión/);
    expect(engine.state()).toMatchObject({ status: 'error', error: expect.stringContaining('no hay sesión') });
  });
});

describe('rutas del chat', () => {
  const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };

  it('envía, informa ocupado, contesta permisos y valida datos', async () => {
    const claude = fakeClaude({ tool: { name: 'Edit', input: { file_path: 'a.md' } }, reply: () => 'hecho' });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    const app = createApp(ctx, { ai: null, engine });
    const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: H, body: JSON.stringify(body) });

    expect((await post('/api/atlas/chat', { text: '' })).status).toBe(400);
    expect((await post('/api/atlas/chat', { text: 'edita a.md' })).status).toBe(202);
    await tick();
    expect((await post('/api/atlas/chat', { text: 'otra' })).status).toBe(409);

    const state = (await (await app.request('/api/atlas/chat', { headers: H })).json()) as { pending: { id: string }[] };
    expect((await post('/api/atlas/chat/permission', { id: 'x', allow: true })).status).toBe(404);
    expect((await post('/api/atlas/chat/permission', { id: state.pending[0]!.id, allow: 'si' })).status).toBe(400);
    expect((await post('/api/atlas/chat/permission', { id: state.pending[0]!.id, allow: true })).status).toBe(200);
    await tick();
    expect(engine.state().messages.at(-1)).toMatchObject({ from: 'atlas', text: 'hecho' });

    expect((await post('/api/atlas/chat/reset', {})).status).toBe(200);
    expect(engine.state().messages).toEqual([]);
  });

  it('exige la cabecera anti-CSRF para enviar', async () => {
    const engine = new AtlasEngine(ctx, { queryFn: fakeClaude({ reply: () => 'x' }).fn });
    const res = await createApp(ctx, { ai: null, engine }).request('/api/atlas/chat', { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4310' }, body: JSON.stringify({ text: 'hola' }) });
    expect(res.status).toBe(403);
    expect(engine.state().messages).toEqual([]);
  });

  it('el flujo en vivo manda el estado al conectar', async () => {
    const engine = new AtlasEngine(ctx, { queryFn: fakeClaude({ reply: () => 'x' }).fn });
    const ac = new AbortController();
    const res = await createApp(ctx, { ai: null, engine }).request('/api/atlas/chat/stream', { signal: ac.signal, headers: H });
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    expect(text).toContain('event: state');
    expect(text).toContain('"status":"off"');
    ac.abort();
    await reader.cancel();
  });
});

describe('hook de permisos (para lo que Claude Code daría por seguro)', () => {
  const hook = (tool_name: string, tool_input: Record<string, unknown>) =>
    preToolUseDecision({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't', session_id: 's', transcript_path: '', cwd: '' } as never);

  it('obliga a preguntar en comandos aunque parezcan inofensivos', () => {
    expect(hook('Bash', { command: 'echo hola' })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } });
  });
  it('bloquea leer secretos dentro de la carpeta de trabajo', () => {
    expect(hook('Read', { file_path: '.env' })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
  });
  it('deja pasar la lectura normal', () => {
    expect(hook('Read', { file_path: 'Indice.md' })).toEqual({});
  });
  it('el motor registra el hook', async () => {
    const claude = fakeClaude({ reply: () => 'ok' });
    const engine = new AtlasEngine(ctx, { queryFn: claude.fn });
    await engine.send('hola');
    expect(claude.calls[0]!.options.hooks?.PreToolUse).toHaveLength(1);
    engine.shutdown();
  });
});

describe('sesión cerrada', () => {
  it('una respuesta tardía de la sesión anterior no toca el turno nuevo', async () => {
    let releaseOld: (() => void) | null = null;
    let n = 0;
    const fn: QueryFn = ({ prompt }) => {
      const mine = ++n;
      const it = (async function* (): AsyncGenerator<SDKMessage> {
        for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
          if (mine === 1) await new Promise<void>((r) => (releaseOld = r));
          const reply = mine === 1 ? 'vieja' : `nueva: ${m.message.content as string}`;
          yield { type: 'result', subtype: 'success', result: reply, session_id: `s${mine}`, total_cost_usd: 0 } as unknown as SDKMessage;
        }
      })();
      return { [Symbol.asyncIterator]: () => it, interrupt: async () => undefined, close: () => undefined };
    };
    const engine = new AtlasEngine(ctx, { queryFn: fn });
    const old = engine.send('uno');
    old.catch(() => undefined);
    await tick();
    engine.reset();
    const fresh = engine.send('dos');
    await tick();
    releaseOld!();
    await expect(fresh).resolves.toBe('nueva: dos');
    expect(ctx.kv.get('atlasEngineSession')).toBe('s2');
    engine.shutdown();
  });
});
