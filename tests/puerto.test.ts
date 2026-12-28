import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { puertoOcupado } from '../src/server/puerto';

describe('puertoOcupado', () => {
  it('detecta que ya hay un servidor escuchando, y que deja de haberlo', async () => {
    const otro = createServer();
    const puerto = await new Promise<number>((r) => otro.listen(0, '127.0.0.1', () => r((otro.address() as { port: number }).port)));
    expect(await puertoOcupado(puerto, '127.0.0.1')).toBe(true);
    await new Promise((r) => otro.close(r));
    expect(await puertoOcupado(puerto, '127.0.0.1')).toBe(false);
  });
});
