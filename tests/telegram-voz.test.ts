// Notas de voz por Telegram: se descargan, se transcriben en el portátil y las contesta Claude. Todo simulado.

import { describe, expect, it } from 'vitest';
import type { AtlasChatState } from '../src/shared/atlas';
import { descargarArchivoTelegram } from '../src/server/telegram/api';
import { PuertaTelegram, type MotorPuerta, type VozPuerta } from '../src/server/telegram/puerta';

const TOKEN = '123456789:AAEXAMPLEexampleEXAMPLEexample_1234';
const CHAT = '5550001';
const ahoraS = () => Math.floor(Date.now() / 1000);

async function hasta(cond: () => boolean, ms = 1500) {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error('No se cumplió a tiempo');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function telegram(updates: unknown[], archivo: { path?: string; bytes?: number } = {}) {
  const enviados: string[] = [];
  const urls: string[] = [];
  let lote: unknown[] | null = updates;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    urls.push(url);
    if (url.includes('/file/bot')) return new Response(new Uint8Array(archivo.bytes ?? 10));
    const metodo = url.split('/').pop();
    if (metodo === 'getUpdates') {
      while (!lote) {
        if (init?.signal?.aborted) throw new Error('abortado');
        await new Promise((r) => setTimeout(r, 2));
      }
      const r = lote;
      lote = null;
      return Response.json({ ok: true, result: r });
    }
    if (metodo === 'getFile') return Response.json({ ok: true, result: { file_path: archivo.path ?? 'voice/file_1.oga' } });
    if (metodo === 'sendMessage') enviados.push((JSON.parse(String(init?.body)) as { text: string }).text);
    return Response.json({ ok: true, result: { message_id: 1 } });
  }) as unknown as typeof fetch;
  return { fetchImpl, enviados, urls };
}

const nota = (id: number, extra: Record<string, unknown> = {}, chat = CHAT) => ({
  update_id: id,
  message: { message_id: id, date: ahoraS(), chat: { id: Number(chat), type: 'private' }, from: { id: Number(chat) }, voice: { file_id: `f${id}`, duration: 4, file_size: 9000, ...extra } },
});

function montar(updates: unknown[], voz: VozPuerta | null, o: { archivo?: { path?: string; bytes?: number }; ocupado?: boolean } = {}) {
  const tg = telegram(updates, o.archivo);
  const recibidos: unknown[][] = [];
  const motor: MotorPuerta & { busy: boolean } = {
    busy: o.ocupado ?? false,
    state: () => ({ pending: [] }) as unknown as AtlasChatState,
    subscribe: () => () => undefined,
    send: async (...a) => (recibidos.push(a), `Respuesta ${recibidos.length}`),
    answer: () => false,
  };
  const puerta = new PuertaTelegram({ token: TOKEN, chatId: CHAT }, motor, { fetchImpl: tg.fetchImpl, log: () => undefined, voz, esperaOcupadoMs: 10 });
  puerta.start();
  return { ...tg, puerta, recibidos, motor };
}

describe('notas de voz', () => {
  it('la nota se transcribe, se enseña lo entendido y la contesta Claude', async () => {
    const m = montar([nota(1)], { transcribirNota: async () => '¿Qué tengo hoy?' });
    await hasta(() => m.enviados.length === 2);
    await m.puerta.stop();
    expect(m.enviados).toEqual(['🎙️ Entendí: «¿Qué tengo hoy?»', 'Respuesta 1']);
    expect(m.recibidos).toEqual([['¿Qué tengo hoy?', 'telegram', { claude: true }]]);
  });

  it('dos notas seguidas se atienden en orden, sin perder ninguna', async () => {
    let n = 0;
    const m = montar([nota(1), nota(2)], { transcribirNota: async () => `nota ${++n}` });
    await hasta(() => m.enviados.length === 4);
    await m.puerta.stop();
    expect(m.recibidos.map((r) => r[0])).toEqual(['nota 1', 'nota 2']);
  });

  it('si Atlas está ocupado, espera a que acabe', async () => {
    const m = montar([nota(1)], { transcribirNota: async () => 'hola' }, { ocupado: true });
    await hasta(() => m.enviados.length === 1);
    expect(m.recibidos).toHaveLength(0);
    m.motor.busy = false;
    await hasta(() => m.recibidos.length === 1);
    await m.puerta.stop();
  });

  it('la de otra persona no se descarga', async () => {
    const m = montar([nota(1, {}, '999')], { transcribirNota: async () => 'hola' });
    await hasta(() => m.urls.filter((u) => u.endsWith('getUpdates')).length >= 2);
    await m.puerta.stop();
    expect(m.urls.some((u) => u.endsWith('getFile'))).toBe(false);
    expect(m.enviados).toEqual([]);
  });

  it.each([
    ['más de 5 minutos', { duration: 301 }],
    ['demasiado grande', { file_size: 30 * 1024 * 1024 }],
  ])('rechaza la de %s sin descargarla', async (_n, extra) => {
    const m = montar([nota(1, extra)], { transcribirNota: async () => 'hola' });
    await hasta(() => m.enviados.length === 1);
    await m.puerta.stop();
    expect(m.enviados[0]).toMatch(/5 minutos/);
    expect(m.urls.some((u) => u.endsWith('getFile'))).toBe(false);
  });

  it('si no se entiende nada o falla la transcripción, lo dice y no molesta a Atlas', async () => {
    const vacia = montar([nota(1)], { transcribirNota: async () => '' });
    await hasta(() => vacia.enviados.length === 1);
    await vacia.puerta.stop();
    expect(vacia.enviados[0]).toMatch(/No he entendido/);
    const rota = montar([nota(1)], { transcribirNota: async () => Promise.reject(new Error('sin ffmpeg')) });
    await hasta(() => rota.enviados.length === 1);
    await rota.puerta.stop();
    expect(rota.enviados[0]).toMatch(/nota de voz/);
    expect([...vacia.recibidos, ...rota.recibidos]).toEqual([]);
  });

  it('sin transcriptor sigue pidiendo texto', async () => {
    const m = montar([nota(1)], null);
    await hasta(() => m.enviados.length === 1);
    await m.puerta.stop();
    expect(m.enviados[0]).toMatch(/Solo texto/);
  });
});

describe('descargarArchivoTelegram', () => {
  it('no filtra el token y corta los archivos grandes o con rutas raras', async () => {
    const red = (async (u: string) => {
      if (u.includes('/file/')) throw new Error(`fallo en ${u}`);
      return Response.json({ ok: true, result: { file_path: 'voice/a.oga' } });
    }) as unknown as typeof fetch;
    const e = await descargarArchivoTelegram(TOKEN, 'x', 100, red).catch((x: Error) => x);
    expect(String(e)).toContain('***');
    expect(String(e)).not.toContain(TOKEN);
    await expect(descargarArchivoTelegram(TOKEN, 'x', 100, telegram([], { bytes: 101 }).fetchImpl)).rejects.toThrow(/grande/);
    await expect(descargarArchivoTelegram(TOKEN, 'x', 100, telegram([], { path: '../../getMe' }).fetchImpl)).rejects.toThrow(/válida/);
  });
});
