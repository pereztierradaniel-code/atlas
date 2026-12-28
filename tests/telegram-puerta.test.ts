// Puerta única de Atlas por Telegram: bot nuevo (TELEGRAM_ATLAS_*), long polling y botones de permiso.
// Todo con fetch simulado: nunca se habla con Telegram de verdad.

import { describe, expect, it } from 'vitest';
import type { AtlasChatState, AtlasPermissionRequest } from '../src/shared/atlas';
import { llamarTelegram, ocultarToken } from '../src/server/telegram/api';
import { montarPuerta, PuertaTelegram, type MotorPuerta } from '../src/server/telegram/puerta';
import { resolveAtlasBot, resolveAvisos, sendTelegram } from '../src/server/telegram/send';

const TOKEN = '123456789:AAEXAMPLEexampleEXAMPLEexample_1234';
const CHAT = '5550001';

describe('resolveAtlasBot y resolveAvisos', () => {
  it('lee solo TELEGRAM_ATLAS_BOT_TOKEN y TELEGRAM_ATLAS_CHAT_ID', () => {
    expect(resolveAtlasBot({})).toBeNull();
    expect(resolveAtlasBot({ TELEGRAM_ATLAS_BOT_TOKEN: TOKEN })).toBeNull();
    expect(resolveAtlasBot({ TELEGRAM_ATLAS_BOT_TOKEN: ` ${TOKEN} `, TELEGRAM_ATLAS_CHAT_ID: ` ${CHAT} ` })).toEqual({ token: TOKEN, chatId: CHAT });
  });

  it('rechaza un chat id que no es un número', () => {
    expect(resolveAtlasBot({ TELEGRAM_ATLAS_BOT_TOKEN: TOKEN, TELEGRAM_ATLAS_CHAT_ID: '@canal' })).toBeNull();
  });

  it('rechaza un grupo (id negativo): cualquiera del grupo podría dar órdenes a Atlas', () => {
    expect(resolveAtlasBot({ TELEGRAM_ATLAS_BOT_TOKEN: TOKEN, TELEGRAM_ATLAS_CHAT_ID: '-100123' })).toBeNull();
  });

  it('los avisos usan el bot nuevo y, si falta, el antiguo como reserva', () => {
    const viejo = { token: 'viejo', chatId: '1' };
    expect(resolveAvisos({ TELEGRAM_ATLAS_BOT_TOKEN: TOKEN, TELEGRAM_ATLAS_CHAT_ID: CHAT }, () => viejo)).toEqual({ token: TOKEN, chatId: CHAT });
    expect(resolveAvisos({}, () => viejo)).toBe(viejo);
    expect(resolveAvisos({}, () => null)).toBeNull();
  });
});

describe('llamarTelegram', () => {
  it('nunca deja el token en el error (red caída ni rechazo)', async () => {
    const red = (async (url: string) => {
      throw new Error(`fallo al abrir ${url}`);
    }) as unknown as typeof fetch;
    await expect(llamarTelegram(TOKEN, 'getMe', {}, red)).rejects.toThrow(/\*\*\*/);
    await llamarTelegram(TOKEN, 'getMe', {}, red).catch((e: Error) => expect(e.message).not.toContain(TOKEN));
    const rechazo = (async () => new Response(JSON.stringify({ ok: false, description: `bad ${TOKEN}` }), { status: 400 })) as unknown as typeof fetch;
    await llamarTelegram(TOKEN, 'getMe', {}, rechazo).catch((e: Error) => {
      expect(e.message).not.toContain(TOKEN);
      expect((e as Error & { status?: number }).status).toBe(400);
    });
  });

  it('sendTelegram tampoco deja el token en la descripción del rechazo', async () => {
    const rechazo = (async () => new Response(JSON.stringify({ ok: false, description: `bad ${TOKEN}` }), { status: 400 })) as unknown as typeof fetch;
    await expect(sendTelegram('hola', { token: TOKEN, chatId: CHAT }, rechazo)).rejects.toThrow(/\*\*\*/);
  });

  it('una respuesta 200 sin ok:true cuenta como fallo (no como lista vacía)', async () => {
    const raro = (async () => new Response('no es json')) as unknown as typeof fetch;
    await expect(llamarTelegram(TOKEN, 'getUpdates', {}, raro)).rejects.toThrow(/inválida/);
  });

  it('ocultarToken tapa cualquier token con forma de token', () => {
    expect(ocultarToken(`x bot${TOKEN}/y`, 'otro')).not.toContain(TOKEN);
  });
});

// --- Simuladores ---

interface Llamada {
  metodo: string;
  body: Record<string, unknown>;
}

/** fetch falso: getUpdates devuelve los lotes en orden y luego espera hasta que se aborta. */
function telegramFalso(lotes: unknown[][]) {
  const llamadas: Llamada[] = [];
  let siguienteId = 100;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const metodo = String(url).split('/').pop()!;
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    llamadas.push({ metodo, body });
    if (metodo === 'getUpdates') {
      // Long polling: espera a que haya un lote nuevo (o a que se aborte).
      while (!lotes.length) {
        if (init.signal?.aborted) throw new Error('abortado');
        await new Promise((r) => setTimeout(r, 2));
      }
      return new Response(JSON.stringify({ ok: true, result: lotes.shift() }));
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: siguienteId++ } }));
  }) as unknown as typeof fetch;
  return { fetchImpl, llamadas, de: (m: string) => llamadas.filter((l) => l.metodo === m) };
}

function motorFalso(respuesta = 'Hola, Dani') {
  const oyentes = new Set<() => void>();
  const st: AtlasChatState = { status: 'idle', messages: [], pending: [], costUsd: 0, error: null } as unknown as AtlasChatState;
  const enviados: [string, string | undefined][] = [];
  const respuestas: [string, boolean][] = [];
  const m: MotorPuerta & { pedir(p: AtlasPermissionRequest): void; enviados: typeof enviados; respuestas: typeof respuestas } = {
    busy: false,
    state: () => st,
    subscribe: (fn) => (oyentes.add(fn), () => oyentes.delete(fn)),
    send: async (text, source) => {
      enviados.push([text, source]);
      return respuesta;
    },
    answer: (id, allow) => {
      const i = st.pending.findIndex((p) => p.id === id);
      if (i < 0) return false;
      st.pending.splice(i, 1);
      respuestas.push([id, allow]);
      for (const fn of oyentes) fn();
      return true;
    },
    pedir: (p) => {
      st.pending.push(p);
      for (const fn of oyentes) fn();
    },
    enviados,
    respuestas,
  };
  return m;
}

const ahoraS = () => Math.floor(Date.now() / 1000);
const msg = (update_id: number, chatId: string | number, text: string, date = ahoraS()) => ({
  update_id,
  message: { message_id: update_id, date, chat: { id: Number(chatId), type: 'private' }, from: { id: Number(chatId) }, text },
});

/** Espera a que se cumpla una condición (el bucle de la puerta es asíncrono). */
async function hasta(cond: () => boolean, ms = 1000) {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('No se cumplió a tiempo');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('PuertaTelegram', () => {
  it('lo que escribe Dani entra en Atlas (source telegram) y la respuesta vuelve por el mismo bot', async () => {
    const tg = telegramFalso([[msg(1, CHAT, '¿Qué tengo hoy?')]]);
    const motor = motorFalso('Hoy tienes dentista a las 10.');
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    await hasta(() => tg.de('sendMessage').length > 0);
    await puerta.stop();
    expect(motor.enviados).toEqual([['¿Qué tengo hoy?', 'telegram']]);
    expect(tg.de('sendMessage')[0]!.body).toMatchObject({ chat_id: CHAT, text: 'Hoy tienes dentista a las 10.' });
    // El siguiente getUpdates confirma el anterior (offset = último + 1) y usa long polling.
    const gets = tg.de('getUpdates');
    expect(gets[0]!.body.timeout).toBeGreaterThan(0);
    expect(gets[1]!.body.offset).toBe(2);
  });

  it('ignora en silencio a cualquier otro chat', async () => {
    const otroEnSuChat = { update_id: 3, message: { message_id: 3, date: ahoraS(), chat: { id: Number(CHAT) }, from: { id: 999 }, text: 'cuela' } };
    const tg = telegramFalso([[msg(1, '999', 'hola'), msg(2, '-100' + CHAT, 'grupo'), otroEnSuChat]]);
    const motor = motorFalso();
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    await hasta(() => tg.de('getUpdates').length >= 2);
    await puerta.stop();
    expect(motor.enviados).toEqual([]);
    expect(tg.de('sendMessage')).toEqual([]);
  });

  it.each(['/comandos', '/ayuda', '/help@AtlasBot'])('%s devuelve la lista de comandos sin pasar por Atlas', async (orden) => {
    const tg = telegramFalso([[msg(1, CHAT, orden)]]);
    const motor = motorFalso();
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    await hasta(() => tg.de('sendMessage').length > 0);
    await puerta.stop();
    expect(motor.enviados).toEqual([]);
    const texto = String(tg.de('sendMessage')[0]!.body.text);
    for (const c of ['/comandos', '/captura', '/start', 'modo auto', 'pendientes']) expect(texto).toContain(c);
  });

  it('no procesa mensajes viejos que se quedaron en cola con el servidor apagado', async () => {
    const tg = telegramFalso([[msg(1, CHAT, 'de ayer', ahoraS() - 86_400)]]);
    const motor = motorFalso();
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    await hasta(() => tg.de('getUpdates').length >= 2);
    await puerta.stop();
    expect(motor.enviados).toEqual([]);
  });

  it('si Atlas está ocupado lo dice sin llamar al motor', async () => {
    const tg = telegramFalso([[msg(1, CHAT, 'otra cosa')]]);
    const motor = motorFalso();
    motor.busy = true;
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    await hasta(() => tg.de('sendMessage').length > 0);
    await puerta.stop();
    expect(motor.enviados).toEqual([]);
    expect(String(tg.de('sendMessage')[0]!.body.text)).toMatch(/ocupad/i);
  });

  it('parte las respuestas largas en trozos que Telegram acepta', async () => {
    const tg = telegramFalso([[msg(1, CHAT, 'largo')]]);
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motorFalso('a'.repeat(9000)), { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    await hasta(() => tg.de('sendMessage').length >= 3);
    await puerta.stop();
    for (const l of tg.de('sendMessage')) expect(String(l.body.text).length).toBeLessThanOrEqual(4000);
  });

  it('cada permiso pendiente sale con botones y Dani lo aprueba con callback_query', async () => {
    const lotes: unknown[][] = [];
    const tg = telegramFalso(lotes);
    const motor = motorFalso();
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    motor.pedir({ id: 'perm-1', tool: 'Bash', summary: 'Quiere ejecutar git status', at: new Date().toISOString() });
    await hasta(() => tg.de('sendMessage').length > 0);
    const env = tg.de('sendMessage')[0]!.body as { text: string; reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] } };
    expect(env.text).toContain('Quiere ejecutar git status');
    const botones = env.reply_markup.inline_keyboard.flat();
    expect(botones.map((b) => b.text)).toEqual(['Permitir', 'Denegar']);
    for (const b of botones) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
    // Un desconocido pulsa: no pasa nada.
    lotes.push([{ update_id: 5, callback_query: { id: 'cq0', from: { id: 999 }, message: { message_id: 100, chat: { id: 999 } }, data: botones[0]!.callback_data } }]);
    // Dani pulsa «Permitir».
    lotes.push([{ update_id: 6, callback_query: { id: 'cq1', from: { id: Number(CHAT) }, message: { message_id: 100, chat: { id: Number(CHAT) } }, data: botones[0]!.callback_data } }]);
    await hasta(() => motor.respuestas.length > 0);
    await hasta(() => tg.de('editMessageText').length > 0);
    await puerta.stop();
    expect(motor.respuestas).toEqual([['perm-1', true]]);
    expect(tg.de('answerCallbackQuery').map((l) => l.body.callback_query_id)).toEqual(['cq1']);
    // El mismo permiso no se vuelve a mandar al cambiar el estado.
    expect(tg.de('sendMessage')).toHaveLength(1);
  });

  it('un botón de un permiso que ya no existe solo responde «ya no está pendiente»', async () => {
    const tg = telegramFalso([[{ update_id: 1, callback_query: { id: 'cq', from: { id: Number(CHAT) }, message: { message_id: 1, chat: { id: Number(CHAT) } }, data: 'p:42:1' } }]]);
    const motor = motorFalso();
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined });
    puerta.start();
    await hasta(() => tg.de('answerCallbackQuery').length > 0);
    await puerta.stop();
    expect(motor.respuestas).toEqual([]);
    expect(String(tg.de('answerCallbackQuery')[0]!.body.text)).toMatch(/ya no/i);
  });

  it('con el token rechazado (401) deja de sondear y no escribe el token en el log', async () => {
    const logs: string[] = [];
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      return new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 });
    }) as unknown as typeof fetch;
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motorFalso(), { fetchImpl, log: (t) => logs.push(t) });
    puerta.start();
    await hasta(() => logs.length > 0);
    await new Promise((r) => setTimeout(r, 30));
    await puerta.stop();
    expect(n).toBe(1);
    expect(logs.join('\n')).not.toContain(TOKEN);
  });

  it('tras un fallo de red espera y vuelve a intentarlo', async () => {
    let n = 0;
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      n++;
      if (n === 1) throw new Error('ECONNRESET');
      await new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(new Error('abortado'))));
      return new Response('{}');
    }) as unknown as typeof fetch;
    const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motorFalso(), { fetchImpl, log: () => undefined, esperaFalloMs: 5 });
    puerta.start();
    await hasta(() => n >= 2);
    await puerta.stop();
  });
});

describe('montarPuerta', () => {
  it('sin el bot de Atlas configurado no hace nada (ni red ni errores)', () => {
    let llamadas = 0;
    const fetchImpl = (async () => (llamadas++, new Response('{}'))) as unknown as typeof fetch;
    expect(montarPuerta(motorFalso(), {}, { fetchImpl })).toBeNull();
    expect(llamadas).toBe(0);
  });

  it('con el bot configurado arranca el sondeo con ese token', async () => {
    const tg = telegramFalso([]);
    const p = montarPuerta(motorFalso(), { TELEGRAM_ATLAS_BOT_TOKEN: TOKEN, TELEGRAM_ATLAS_CHAT_ID: CHAT }, { fetchImpl: tg.fetchImpl, log: () => undefined });
    expect(p).not.toBeNull();
    await hasta(() => tg.de('getUpdates').length > 0);
    await p!.stop();
    expect(p!.activa).toBe(false);
  });
});
