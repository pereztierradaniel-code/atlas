import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { liveStateHandler } from '../src/server/routes/live-state';

describe('flujo en vivo', () => {
  it('un cambio que llega mientras se está enviando otro sale enseguida, no en el siguiente ping', async () => {
    let avisar = () => {};
    let n = 0;
    const fuente = {
      subscribe: (fn: () => void) => ((avisar = fn), () => {}),
      // El segundo cambio llega justo durante el envío del primero.
      state: () => {
        if (++n === 1) queueMicrotask(() => avisar());
        return { n };
      },
    };
    const app = new Hono();
    app.get('/s', liveStateHandler(fuente));
    const ctl = new AbortController();
    const res = await app.request('/s', { signal: ctl.signal });
    const lector = res.body!.getReader();
    const dec = new TextDecoder();
    let texto = '';
    const leer = (async () => {
      while (!texto.includes('"n":2')) {
        const { value, done } = await lector.read();
        if (done) break;
        texto += dec.decode(value);
      }
    })();
    await Promise.race([leer, new Promise((r) => setTimeout(r, 1000))]);
    ctl.abort();
    void lector.cancel();
    expect(texto).toContain('"n":2');
  });
});
