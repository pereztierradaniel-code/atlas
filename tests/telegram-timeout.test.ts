import { describe, expect, it } from 'vitest';
import { sendTelegram } from '../src/server/telegram/send';

describe('sendTelegram', () => {
  it('lleva un tiempo límite, para que una conexión colgada no bloquee los reintentos de la cola', async () => {
    let senal: AbortSignal | null | undefined;
    const fetchFalso = (async (_url: unknown, init?: RequestInit) => {
      senal = init?.signal;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    await sendTelegram('hola', { token: '123456:' + 'a'.repeat(35), chatId: '1' }, fetchFalso);
    expect(senal).toBeInstanceOf(AbortSignal);
    expect(senal!.aborted).toBe(false);
  });

  it('si se corta por tiempo, el error no enseña el token', async () => {
    const token = '123456:' + 'b'.repeat(35);
    const fetchFalso = (async () => {
      throw new Error(`The operation was aborted due to timeout https://api.telegram.org/bot${token}/sendMessage`);
    }) as typeof fetch;
    await expect(sendTelegram('hola', { token, chatId: '1' }, fetchFalso)).rejects.toThrow(/No se pudo contactar con Telegram/);
    await expect(sendTelegram('hola', { token, chatId: '1' }, fetchFalso)).rejects.not.toThrow(token);
  });
});
