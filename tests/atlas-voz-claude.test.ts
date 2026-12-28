import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { AtlasEngine, type QueryFn } from '../src/server/engine/engine';
import { montar, reservaFalsa, type Montaje } from './motor-openrouter-falso';

let m: Montaje | null = null;
afterEach(() => {
  m?.motor.dispose();
  m = null;
});

describe('mensajes que van directos a Claude (voz)', () => {
  it('los contesta Claude aunque la reserva esté apagada, y el texto escrito sigue con los gratuitos', async () => {
    const r = reservaFalsa('Soy Claude.');
    m = montar(() => ({ texto: 'Soy el gratuito.' }), { reserva: r.motor, reservaActiva: false });
    expect(await m.motor.send('por voz', 'telegram', { claude: true })).toBe('Soy Claude.');
    expect(m.peticiones).toHaveLength(0);
    expect(await m.motor.send('escrito', 'telegram')).toBe('Soy el gratuito.');
    expect(r.enviados).toHaveLength(1);
  });

  it('un mensaje largo llega entero: se recorta el contexto, no lo que ha dicho Dani', async () => {
    const r = reservaFalsa();
    m = montar(() => ({ texto: 'x'.repeat(300) }), { reserva: r.motor });
    for (let i = 0; i < 6; i++) await m.motor.send(`previo ${i} ${'y'.repeat(300)}`);
    const largo = `${'z'.repeat(3300)} FINAL`;
    await m.motor.send(largo, 'telegram', { claude: true });
    expect(r.enviados[0]!.endsWith(largo)).toBe(true);
    expect(r.enviados[0]!.length).toBeLessThanOrEqual(4000);
  });

  it('si Claude ha llegado a su límite, contesta el gratuito', async () => {
    const r = reservaFalsa(new Error("You've hit your session limit · resets 7pm"));
    m = montar(() => ({ texto: 'Te atiendo yo.' }), { reserva: r.motor });
    expect(await m.motor.send('hola', 'telegram', { claude: true })).toBe('Te atiendo yo.');
    expect(m.motor.state().error).toBeNull();
    expect(m.motor.busy).toBe(false);
  });

  it('con otro fallo no se repite el turno: Claude pudo haber hecho ya algo', async () => {
    const r = reservaFalsa(new Error('Demasiados pasos seguidos'));
    m = montar(() => ({ texto: 'no' }), { reserva: r.motor, reservaActiva: true });
    await expect(m.motor.send('hola', 'telegram', { claude: true })).rejects.toThrow('Demasiados pasos');
    expect(r.enviados).toHaveLength(1);
    expect(m.peticiones).toHaveLength(0);
  });

  it('un «success» marcado como error es un fallo, no una respuesta', async () => {
    const queryFn = ((p: { prompt: AsyncIterable<unknown> }) =>
      Object.assign(
        (async function* () {
          for await (const _ of p.prompt) yield { type: 'result', subtype: 'success', is_error: true, result: "You've hit your limit", session_id: 's' } as unknown as SDKMessage;
        })(),
        { interrupt: async () => undefined, close: () => undefined },
      )) as unknown as QueryFn;
    const motor = new AtlasEngine(createContext(loadConfig({ databasePath: ':memory:' })), { queryFn });
    await expect(motor.send('hola')).rejects.toThrow(/limit/);
    motor.shutdown();
  });
});
