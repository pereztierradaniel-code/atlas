import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { AnimoTelegram } from '../src/server/telegram/animo';
import { listMood } from '../src/server/mood';

const TZ = 'Europe/Madrid';
let ctx: AppContext;
let ahora: Date;
let llamadas: { metodo: string; params: Record<string, unknown> }[];
let animo: AnimoTelegram;

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: TZ });
  ahora = new Date('2026-12-04T09:02:00Z'); // 10:02 en Madrid
  ctx.now = () => ahora;
  llamadas = [];
  animo = new AnimoTelegram(ctx, async (metodo, params) => {
    llamadas.push({ metodo, params });
    return { message_id: 77 };
  });
});

const teclado = (i = 0) => (llamadas[i]!.params.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard.flat();

describe('ánimo por Telegram', () => {
  it('pregunta una sola vez por franja, con cinco caras', async () => {
    await animo.revisar();
    await animo.revisar();
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.metodo).toBe('sendMessage');
    expect(teclado()).toHaveLength(5);
  });

  it('no pregunta fuera de las franjas', async () => {
    ahora = new Date('2026-12-04T11:30:00Z'); // 12:30
    await animo.revisar();
    expect(llamadas).toHaveLength(0);
  });

  it('no pregunta si ya está apuntado en la web', async () => {
    ctx.db.prepare("INSERT INTO mood_logs (id, date, slot, mood, energy, origin, created_at, updated_at) VALUES ('x','2026-12-04','10',3,3,'web','t','t')").run();
    await animo.revisar();
    expect(llamadas).toHaveLength(0);
  });

  it('ánimo y después energía: guarda el registro y cierra el mensaje', async () => {
    await animo.revisar();
    const cara = teclado().find((b) => b.callback_data.endsWith(':4'))!;
    const r1 = await animo.boton(cara.callback_data, 77);
    expect(r1).toMatch(/energía/i);
    const editar = llamadas.at(-1)!;
    expect(editar.metodo).toBe('editMessageText');
    const energia = (editar.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard.flat();
    expect(energia).toHaveLength(5);
    await animo.boton(energia[1]!.callback_data, 77); // energía 2
    expect(listMood(ctx, '2026-12-04', '2026-12-04')).toMatchObject([{ slot: '10', mood: 4, energy: 2, origin: 'telegram' }]);
    expect(llamadas.at(-1)!.metodo).toBe('editMessageText');
  });

  it('un botón antiguo no pisa lo apuntado después en la web', async () => {
    await animo.revisar();
    const cara = teclado().find((b) => b.callback_data.endsWith(':4'))!;
    await animo.boton(cara.callback_data, 77);
    const energia = (llamadas.at(-1)!.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard.flat();
    ctx.db.prepare("INSERT INTO mood_logs (id, date, slot, mood, energy, origin, created_at, updated_at) VALUES ('w','2026-12-04','10',2,5,'web','t','t')").run();
    expect(await animo.boton(energia[0]!.callback_data, 77)).toMatch(/web/i);
    expect(listMood(ctx, '2026-12-04', '2026-12-04')).toMatchObject([{ mood: 2, energy: 5, origin: 'web' }]);
  });

  it('pasada una hora los botones caducan y no se guarda nada', async () => {
    await animo.revisar();
    const cara = teclado()[2]!;
    ahora = new Date(ahora.getTime() + 61 * 60_000);
    const r = await animo.boton(cara.callback_data, 77);
    expect(r).toMatch(/caduc/i);
    expect(listMood(ctx, '2026-12-04', '2026-12-04')).toHaveLength(0);
  });

  it('respeta las horas de silencio', async () => {
    ahora = new Date('2026-12-04T20:10:00Z'); // 21:10, fuera del silencio (23 a 9): pregunta
    await animo.revisar();
    expect(llamadas).toHaveLength(1);
  });

  it('ignora datos de botón mal formados', async () => {
    expect(await animo.boton('a:m:20261204:10:9', 77)).toMatch(/no válido|caduc/i);
    expect(await animo.boton('a:zz', 77)).toMatch(/no válido/i);
    expect(listMood(ctx, '2026-12-04', '2026-12-04')).toHaveLength(0);
  });
});
