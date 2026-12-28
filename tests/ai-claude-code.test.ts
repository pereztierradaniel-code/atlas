import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { ClaudeCodeProvider, createAiProvider } from '../src/server/ai/provider';

/** queryFn falso: guarda lo que recibe y devuelve el resultado indicado. */
function fakeQuery(result: Record<string, unknown>) {
  const seen: { prompt: unknown; options: Record<string, unknown>; blocks: unknown[] } = { prompt: null, options: {}, blocks: [] };
  const fn = (args: { prompt: unknown; options: Record<string, unknown> }) => {
    seen.prompt = args.prompt;
    seen.options = args.options;
    return (async function* () {
      if (typeof args.prompt !== 'string') {
        for await (const m of args.prompt as AsyncIterable<{ message: { content: unknown } }>) seen.blocks.push(m.message.content);
      }
      yield { type: 'result', subtype: 'success', is_error: false, result: '', ...result };
    })();
  };
  return { fn: fn as never, seen };
}

describe('proveedor de IA con la sesión de Claude Code', () => {
  it('responde texto sin herramientas ni clave de API', async () => {
    const { fn, seen } = fakeQuery({ result: 'Hola, Dani' });
    process.env.ANTHROPIC_API_KEY = 'sk-secreta-de-prueba';
    try {
      const p = new ClaudeCodeProvider('claude-haiku-5-5', fn);
      const out = await p.complete({ system: 'Eres útil', messages: [{ role: 'user', content: 'hola' }] });
      expect(out).toBe('Hola, Dani');
      expect(seen.options.tools).toEqual([]);
      expect(seen.options.settingSources).toEqual([]);
      expect(seen.options.persistSession).toBe(false);
      expect(seen.options.systemPrompt).toBe('Eres útil');
      expect((seen.options.env as Record<string, string>).ANTHROPIC_API_KEY).toBeUndefined();
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it('devuelve el JSON estructurado como texto', async () => {
    const { fn, seen } = fakeQuery({ structured_output: { items: [] } });
    const p = new ClaudeCodeProvider('m', fn);
    const out = await p.complete({ system: 's', messages: [{ role: 'user', content: 'x' }], jsonSchema: { type: 'object' } });
    expect(JSON.parse(out)).toEqual({ items: [] });
    expect(seen.options.outputFormat).toEqual({ type: 'json_schema', schema: { type: 'object' } });
  });

  it('envía la imagen como bloque base64 junto al texto', async () => {
    const { fn, seen } = fakeQuery({ result: 'ok' });
    const p = new ClaudeCodeProvider('m', fn);
    await p.complete({ system: 's', messages: [{ role: 'user', content: 'mira' }], image: { mediaType: 'image/png', base64: 'QUJD' } });
    const content = seen.blocks[0] as Array<Record<string, unknown>>;
    expect(content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } });
    expect(content[1]).toMatchObject({ type: 'text' });
  });

  it('incluye el historial de la conversación en el texto', async () => {
    const { fn, seen } = fakeQuery({ result: 'ok' });
    const p = new ClaudeCodeProvider('m', fn);
    await p.complete({ system: 's', messages: [{ role: 'user', content: 'uno' }, { role: 'assistant', content: 'dos' }, { role: 'user', content: 'tres' }] });
    const text = String(seen.prompt);
    expect(text).toContain('uno');
    expect(text).toContain('dos');
    expect(text.indexOf('tres')).toBeGreaterThan(text.indexOf('dos'));
  });

  it('traduce un error de la sesión a un 502 claro', async () => {
    const { fn } = fakeQuery({ is_error: true, subtype: 'error_during_execution', result: 'Not logged in' });
    const p = new ClaudeCodeProvider('m', fn);
    await expect(p.complete({ system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ status: 502 });
  });

  it('avisa con claridad cuando el login de Claude Code ha caducado', async () => {
    const { fn } = fakeQuery({ is_error: true, result: 'Failed to authenticate: this login reached its time limit' });
    const p = new ClaudeCodeProvider('m', fn);
    await expect(p.complete({ system: 's', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ status: 502, message: expect.stringContaining('claude auth login') });
  });

  it('un AI_PROVIDER mal escrito deja la IA apagada, y vacío usa Claude Code', () => {
    const prev = process.env.AI_PROVIDER;
    try {
      process.env.AI_PROVIDER = 'claud-code';
      expect(loadConfig({}).ai.provider).toBe('none');
      delete process.env.AI_PROVIDER;
      expect(loadConfig({}).ai.provider).toBe('claude-code');
    } finally {
      if (prev === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = prev;
    }
  });

  it('se activa por defecto y se puede desactivar', () => {
    const base = { apiKey: undefined, model: 'x', dailyLimit: 2 } as const;
    const ctx = (provider: 'none' | 'claude-code' | 'anthropic') => createContext(loadConfig({ databasePath: ':memory:', ai: { ...base, provider } }));
    expect(createAiProvider(ctx('claude-code'))?.name).toBe('claude-code');
    expect(createAiProvider(ctx('none'))).toBeNull();
  });
});
