// Todos los permisos de la Oficina se pueden responder desde Telegram. Todo simulado: sin red ni Claude.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtlasChatState } from '../src/shared/atlas';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { FloorSession } from '../src/server/oficina/office';
import { PuertaTelegram, type MotorPuerta, type OficinaPuerta } from '../src/server/telegram/puerta';

const TOKEN = '123456789:AAEXAMPLEexampleEXAMPLEexample_1234';
const CHAT = '5550001';

function telegramFalso(fallos = 0) {
  const llamadas: { metodo: string; body: Record<string, any> }[] = [];
  const lotes: unknown[][] = [];
  let siguienteId = 100;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const metodo = String(url).split('/').pop()!;
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, any>;
    if (metodo === 'getUpdates') {
      while (!lotes.length) {
        if (init.signal?.aborted) throw new Error('abortado');
        await new Promise((r) => setTimeout(r, 2));
      }
      return new Response(JSON.stringify({ ok: true, result: lotes.shift() }));
    }
    llamadas.push({ metodo, body });
    if (metodo === 'sendMessage' && fallos-- > 0) return new Response(JSON.stringify({ ok: false, description: 'caído' }), { status: 500 });
    return new Response(JSON.stringify({ ok: true, result: { message_id: siguienteId++ } }));
  }) as unknown as typeof fetch;
  let update = 1;
  const pulsar = (data: string) =>
    lotes.push([{ update_id: update++, callback_query: { id: 'c', from: { id: Number(CHAT) }, data, message: { message_id: 100, chat: { id: Number(CHAT) } } } }]);
  return { fetchImpl, pulsar, de: (m: string) => llamadas.filter((l) => l.metodo === m) };
}

const motor: MotorPuerta = {
  busy: false,
  state: () => ({ status: 'idle', messages: [], pending: [], costUsd: 0, error: null }) as unknown as AtlasChatState,
  subscribe: () => () => undefined,
  send: async () => '',
  answer: () => false,
};

function oficinaFalsa() {
  let fn = () => undefined as void;
  let pendientes: ReturnType<OficinaPuerta['permisos']> = [];
  const respuestas: [string, boolean][] = [];
  const o: OficinaPuerta = {
    subscribe: (f) => ((fn = f), () => undefined),
    permisos: () => pendientes,
    responderPermiso: (id, allow) => {
      if (!pendientes.some((p) => p.id === id)) return false;
      respuestas.push([id, allow]);
      pendientes = pendientes.filter((p) => p.id !== id);
      fn();
      return true;
    },
  };
  const pedir = (id: string, summary = 'Ejecutar: npm test') => {
    pendientes = [...pendientes, { id, tool: 'Bash', summary, at: '2026-12-07T10:00:00Z', piso: 'Investigación' }];
    fn();
  };
  const quitar = (id: string) => {
    pendientes = pendientes.filter((p) => p.id !== id);
    fn();
  };
  return { o, pedir, quitar, respuestas };
}

async function hasta(cond: () => boolean, ms = 1000) {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('No se cumplió a tiempo');
    await new Promise((r) => setTimeout(r, 5));
  }
}

let puerta: PuertaTelegram | null = null;
afterEach(async () => {
  await puerta?.stop();
  puerta = null;
  vi.unstubAllEnvs();
});

function montar(fallos = 0) {
  const tg = telegramFalso(fallos);
  const of = oficinaFalsa();
  puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined, oficina: of.o, reintentoPermisoMs: 10 });
  puerta.start();
  return { tg, of };
}

const botones = (l: { body: Record<string, any> }) => l.body.reply_markup.inline_keyboard[0] as { text: string; callback_data: string }[];

describe('permisos de la Oficina por Telegram', () => {
  it('llega con botones, dice el piso y «Permitir» lo aprueba', async () => {
    const { tg, of } = montar();
    of.pedir('a');
    await hasta(() => tg.de('sendMessage').length === 1);
    const envio = tg.de('sendMessage')[0]!;
    expect(envio.body.text).toContain('Investigación');
    expect(envio.body.text).toContain('npm test');
    expect(botones(envio).map((b) => b.text)).toEqual(['Permitir', 'Denegar']);
    tg.pulsar(botones(envio)[0]!.callback_data);
    await hasta(() => tg.de('editMessageText').length === 1);
    expect(of.respuestas).toEqual([['a', true]]);
    expect(tg.de('editMessageText')[0]!.body.text).toContain('Permitido');
  });

  it('un segundo permiso con el primero aún pendiente también llega', async () => {
    const { tg, of } = montar();
    of.pedir('a');
    of.pedir('b', 'Editar x.ts');
    await hasta(() => tg.de('sendMessage').length === 2);
  });

  it('si el envío falla, se reintenta', async () => {
    const { tg, of } = montar(1);
    of.pedir('a');
    await hasta(() => tg.de('sendMessage').length === 2);
  });

  it('si se responde en la Oficina o caduca, el mensaje lo dice y pierde los botones', async () => {
    const { tg, of } = montar();
    of.pedir('a');
    await hasta(() => tg.de('sendMessage').length === 1);
    await new Promise((r) => setTimeout(r, 10));
    of.quitar('a');
    await hasta(() => tg.de('editMessageText').length === 1);
    expect(tg.de('editMessageText')[0]!.body.text).toMatch(/Ya no está pendiente/);
  });

  it('un botón de antes de reiniciar no aprueba un permiso nuevo', async () => {
    const { tg, of } = montar();
    of.pedir('a');
    await hasta(() => tg.de('sendMessage').length === 1);
    tg.pulsar('p:1:1');
    await hasta(() => tg.de('answerCallbackQuery').length === 1);
    expect(of.respuestas).toEqual([]);
  });
});

describe('los pisos no usan el gancho antiguo de permisos', () => {
  const entorno = async () => {
    let env: Record<string, string> = {};
    const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
    const sesion = new FloorSession(ctx, { id: 'startup', numero: 1, nombre: 'Investigación', cwd: process.cwd(), triggers: [], equipo: [], cadena: [] } as never, {
      queryFn: ((p: { options: { env: Record<string, string> } }) => {
        env = p.options.env;
        return { [Symbol.asyncIterator]: async function* () {}, close: () => undefined, interrupt: async () => undefined };
      }) as never,
    });
    sesion.send('hola').catch(() => undefined);
    sesion.shutdown();
    return env;
  };

  it('con el bot de Atlas, el piso avisa al gancho de que los permisos los lleva el servidor', async () => {
    vi.stubEnv('TELEGRAM_ATLAS_BOT_TOKEN', TOKEN);
    vi.stubEnv('TELEGRAM_ATLAS_CHAT_ID', CHAT);
    expect((await entorno()).PERSONALOS_OFICINA_TELEGRAM).toBe('1');
  });

  it('sin bot de Atlas no cambia nada', async () => {
    vi.stubEnv('TELEGRAM_ATLAS_BOT_TOKEN', '');
    expect((await entorno()).PERSONALOS_OFICINA_TELEGRAM).toBeUndefined();
  });
});
