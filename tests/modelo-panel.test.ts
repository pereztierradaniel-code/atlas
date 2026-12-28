import { describe, expect, it } from 'vitest';
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { textoMotor } from '../src/client/pages/atlas/format';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { AtlasEngine, type EngineQuery, type QueryFn } from '../src/server/engine/engine';
import { AtlasOpenRouterEngine } from '../src/server/atlas-motor/motor-openrouter';
import { AlmacenMemoria } from '../src/server/openrouter/almacen';
import { Catalogo } from '../src/server/openrouter/catalogo';
import { Rotador } from '../src/server/openrouter/rotador';
import type { AtlasChatState } from '../src/shared/atlas';
import { nombreModelo } from '../src/shared/modelos';
import { QUICK_BUTTONS } from '../src/shared/terminales';

const claude: QueryFn = ({ prompt }) => {
  const it = (async function* (): AsyncGenerator<SDKMessage> {
    yield { type: 'system', subtype: 'init', session_id: 's', model: 'claude-opus-5-6' } as unknown as SDKMessage;
    for await (const m of prompt as AsyncIterable<SDKUserMessage>) {
      void m;
      yield { type: 'result', subtype: 'success', result: 'ok', session_id: 's', total_cost_usd: 0 } as unknown as SDKMessage;
    }
  })();
  return { [Symbol.asyncIterator]: () => it, interrupt: async () => undefined, close: () => void it.return(undefined) } as EngineQuery;
};

describe('modelo que enseña el panel', () => {
  it('pone nombres legibles', () => {
    expect(nombreModelo('claude-opus-5-6')).toBe('Claude Opus 5.6');
    expect(nombreModelo('claude-haiku-5-5-20260101')).toBe('Claude Haiku 5.5');
    expect(nombreModelo('claude-opus-5-6[1m]')).toBe('Claude Opus 5.6');
    expect(nombreModelo('nvidia/nemotron-3-ultra:free')).toBe('nemotron-3-ultra:free');
  });

  it('la fila «Motor» dice el modelo y qué hace', () => {
    const st = (status: AtlasChatState['status'], id?: string): AtlasChatState => ({ status, messages: [], pending: [], costUsd: 0, error: null, ...(id ? { modelo: { id, motivo: '', desde: '' } } : {}) });
    expect(textoMotor(st('idle', 'nvidia/nemotron-3-ultra:free'))).toBe('nemotron-3-ultra · libre');
    expect(textoMotor(st('thinking', 'claude-opus-5-6'))).toBe('Claude Opus 5.6 · ocupado');
    expect(textoMotor(st('off'))).toBe('Claude · apagado');
    // El tamaño técnico no cabe en la fila.
    expect(textoMotor(st('idle', 'nvidia/nemotron-3-ultra-550b-a55b:free'))).toBe('nemotron-3-ultra · libre');
    expect(textoMotor(null)).toBe('Sin conexión');
  });

  it('con Claude, dice el modelo real de la sesión y lo recuerda tras reiniciar', async () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
    const m = new AtlasEngine(ctx, { queryFn: claude });
    await m.send('hola');
    expect(m.state().modelo?.id).toBe('claude-opus-5-6');
    expect(new AtlasEngine(ctx, { queryFn: claude }).state().modelo?.id).toBe('claude-opus-5-6');
    expect(new AtlasEngine(ctx, { queryFn: claude, model: 'claude-sonnet-5-6' }).state().modelo?.id).toBe('claude-sonnet-5-6');
  });

  it('con OpenRouter, antes del primer mensaje dice el que se va a usar', () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
    const m = new AtlasOpenRouterEngine(ctx, { rotador: new Rotador(() => ['a/uno:free', 'b/dos:free'], new AlmacenMemoria()), chat: async () => { throw new Error('sin red'); } });
    expect(m.state().modelo?.id).toBe('a/uno:free');
  });

  it('recién arrancado, el catálogo guardado ya vale para saber el predeterminado', async () => {
    const almacen = new AlmacenMemoria();
    const modelo = { id: 'a/uno:free', name: 'Uno', context_length: 100_000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] };
    await new Catalogo({ modelos: async () => [modelo] as never }, almacen).cargar();
    const reiniciado = new Catalogo({ modelos: async () => { throw new Error('sin red'); } }, almacen);
    expect(reiniciado.listar().map((m) => m.id)).toEqual(['a/uno:free']);
  });

  it('con OpenRouter y sin catálogo no dice «Claude»', () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
    const m = new AtlasOpenRouterEngine(ctx, { rotador: new Rotador(() => [], new AlmacenMemoria()), chat: async () => { throw new Error('sin red'); } });
    expect(textoMotor(m.state())).toBe('Modelo gratuito · apagado');
  });

  it('los botones de terminal abren Opus 5.6 y Sonnet 5.6', () => {
    const modelo = (id: string) => QUICK_BUTTONS.find((b) => b.id === id)!.modelo;
    expect(modelo('claude-opus')).toBe('claude-opus-5-6');
    expect(modelo('claude-sonnet')).toBe('claude-sonnet-5-6');
  });
});
