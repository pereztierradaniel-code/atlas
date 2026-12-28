import { describe, expect, it } from 'vitest';
import type { TerminalEvent, TerminalResumen, TerminalSession } from '@shared/terminales';
import { leerPermiso, TerminalesTelegram, type GestorTg } from '../src/server/telegram/terminalesTg';

const PANTALLA_CLAUDE = [
  '● Bash(npm install left-pad)',
  '',
  ' Bash command',
  '   npm install left-pad',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  "   2. Yes, and don't ask again for npm install commands in C:\\web",
  '   3. No, and tell Claude what to do differently (esc)',
  '',
];

const PANTALLA_CODEX = [
  'Would you like to run the following command?',
  '  $ npm run build',
  '› 1. Yes, proceed (y)',
  "  2. Yes, and don't ask again for this command (p)",
  '  3. No, and tell Codex what to do differently (esc)',
];

describe('leerPermiso', () => {
  it('saca las opciones numeradas de Claude (el número se teclea; «(esc)» es Escape)', () => {
    const p = leerPermiso(PANTALLA_CLAUDE);
    expect(p.bloque).toContain('npm install left-pad');
    expect(p.opciones.map((o) => o.teclas)).toEqual(['1', '2', '\x1b']);
    expect(p.opciones[0]!.etiqueta).toBe('1. Yes');
  });

  it('en Codex usa la letra del atajo', () => {
    expect(leerPermiso(PANTALLA_CODEX).opciones.map((o) => o.teclas)).toEqual(['y', 'p', '\x1b']);
  });

  it('sin opciones numeradas ofrece Enter y Esc', () => {
    const p = leerPermiso(['Permission required', 'Allow once   Allow always   Reject']);
    expect(p.opciones.map((o) => o.teclas)).toEqual(['\r', '\x1b']);
  });
});

function montar(pantallaInicial: string[], salida = '') {
  let pantalla = pantallaInicial;
  const oyentes: ((ev: TerminalEvent) => void)[] = [];
  const escrito: string[] = [];
  const sesion = { id: 's1', nombre: 'T3 web hotel', viva: true } as unknown as TerminalResumen;
  const gestor: GestorTg = {
    on: (fn) => (oyentes.push(fn), () => undefined),
    state: () => ({ sesiones: [sesion] }),
    obtener: () => sesion as unknown as TerminalSession,
    estaViva: () => true,
    pantallaDe: () => pantalla,
    cwdDe: () => null,
    leerSalida: () => ({ trozos: [{ datos: salida }] }),
    escribir: (_id, d) => void escrito.push(d),
  };
  const llamadas: { metodo: string; params: Record<string, unknown> }[] = [];
  const fotos: string[] = [];
  const tg = new TerminalesTelegram(
    gestor,
    async (metodo, params) => {
      llamadas.push({ metodo, params });
      return { message_id: 77 };
    },
    async (_png, pie) => void fotos.push(pie),
    { esperaPintadoMs: 0, capturar: async () => Buffer.from('png'), log: () => undefined },
  );
  tg.start();
  const estado = (e: TerminalEvent extends infer T ? (T extends { tipo: 'estado'; estado: infer S } ? S : never) : never) =>
    oyentes.forEach((f) => f({ tipo: 'estado', sesionId: 's1', estado: e }));
  const esperar = () => new Promise((r) => setTimeout(r, 10));
  return { tg, estado, esperar, escrito, llamadas, fotos, cambiarPantalla: (p: string[]) => (pantalla = p) };
}

describe('TerminalesTelegram', () => {
  it('manda el permiso con un botón por opción y al pulsar teclea esa opción', async () => {
    const m = montar(PANTALLA_CLAUDE);
    m.estado('permiso');
    await m.esperar();
    const envio = m.llamadas.find((l) => l.metodo === 'sendMessage')!;
    expect(String(envio.params.text)).toContain('T3 web hotel pide permiso.\nPara:');
    const teclado = (envio.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
    expect(teclado).toHaveLength(3);
    const r = await m.tg.boton(teclado[0]![0]!.callback_data, 77);
    expect(r).toContain('1. Yes');
    expect(m.escrito).toEqual(['1']);
    // Un segundo toque ya no teclea nada.
    expect(await m.tg.boton(teclado[1]![0]!.callback_data, 77)).toMatch(/ya no está pendiente/);
    expect(m.escrito).toEqual(['1']);
  });

  it('no teclea si en la pantalla ya hay otra pregunta (o ninguna)', async () => {
    const m = montar(PANTALLA_CLAUDE);
    m.estado('permiso');
    await m.esperar();
    const teclado = (m.llamadas[0]!.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
    m.cambiarPantalla(PANTALLA_CODEX);
    expect(await m.tg.boton(teclado[0]![0]!.callback_data, 77)).toMatch(/ya no está pendiente/);
    expect(m.escrito).toEqual([]);
  });

  it('si se responde en el PC, el mensaje se marca y el botón ya no vale', async () => {
    const m = montar(PANTALLA_CLAUDE);
    m.estado('permiso');
    await m.esperar();
    const teclado = (m.llamadas[0]!.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
    m.estado('activa');
    await m.esperar();
    expect(m.llamadas.some((l) => l.metodo === 'editMessageText' && String(l.params.text).includes('Respondido en el PC'))).toBe(true);
    expect(await m.tg.boton(teclado[0]![0]!.callback_data, 77)).toMatch(/ya no está pendiente/);
    expect(m.escrito).toEqual([]);
  });

  const envios = (m: ReturnType<typeof montar>) => m.llamadas.filter((l) => l.metodo === 'sendMessage');

  it('si aparece otro permiso sin cambiar de estado, también llega', async () => {
    const m = montar(PANTALLA_CLAUDE);
    m.estado('permiso');
    await m.esperar();
    m.cambiarPantalla(PANTALLA_CODEX);
    m.tg.revisar();
    m.tg.revisar();
    await m.esperar();
    expect(envios(m)).toHaveLength(2);
    // Sin cambios no se repite.
    m.tg.revisar();
    await m.esperar();
    expect(envios(m)).toHaveLength(2);
  });

  it('tras responder no repite el mismo enseguida, pero sí el siguiente', async () => {
    const m = montar(PANTALLA_CLAUDE);
    m.estado('permiso');
    await m.esperar();
    const teclado = (envios(m)[0]!.params.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
    await m.tg.boton(teclado[0]![0]!.callback_data, 77);
    m.tg.revisar();
    m.tg.revisar();
    await m.esperar();
    expect(envios(m)).toHaveLength(1);
    m.cambiarPantalla(PANTALLA_CODEX);
    m.tg.revisar();
    m.tg.revisar();
    await m.esperar();
    expect(envios(m)).toHaveLength(2);
  });

  it('no manda fotos solas al terminar un turno: solo cuando se piden', async () => {
    const m = montar([], 'Local: http://localhost:5173/');
    m.estado('activa');
    m.estado('esperando');
    await m.esperar();
    expect(m.fotos).toEqual([]);
    expect(await m.tg.comando('/fuera')).toBeNull();
  });

  it('/captura manda las fotos y se niega con webs de fuera', async () => {
    const m = montar([], 'Local: http://localhost:5173/');
    expect(await m.tg.comando('/captura T3')).toMatch(/enviadas/);
    expect(m.fotos).toHaveLength(2);
    expect(await m.tg.capturaPedida({ url: 'https://example.com' })).toMatch(/Solo puedo/);
    expect(await m.tg.comando('hola')).toBeNull();
  });
});
