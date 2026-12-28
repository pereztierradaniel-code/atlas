// Flujo en vivo (SSE) de un estado: lo envía al conectar y cada vez que cambia, con un ping cada 15 s.
// Lo usan el chat de Atlas y la oficina.

import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';

const PING_MS = 15_000;

export interface LiveSource {
  subscribe(fn: () => void): () => void;
  state(): unknown;
}

/** Devuelve una funcion de ruta con un limite de conexiones abiertas a la vez. */
export function liveStateHandler(source: LiveSource, maxStreams = 4) {
  let openStreams = 0;
  return (c: Context) => {
    if (openStreams >= maxStreams) return c.json({ error: 'Demasiadas conexiones abiertas' }, 429);
    openStreams++;
    let released = false;
    const release = () => {
      if (!released) openStreams--;
      released = true;
    };
    const signal = c.req.raw.signal;
    return streamSSE(
      c,
      async (stream) => {
        let dirty = true;
        let wake: (() => void) | null = null;
        const off = source.subscribe(() => {
          dirty = true;
          wake?.();
        });
        try {
          while (!signal.aborted && !stream.aborted) {
            if (dirty) {
              dirty = false;
              await stream.writeSSE({ event: 'state', data: JSON.stringify(source.state()) });
            } else {
              await stream.writeSSE({ event: 'ping', data: '' });
            }
            // Si algo cambió durante el envío, no se espera: nadie habría despertado al bucle.
            if (dirty) continue;
            let ping: ReturnType<typeof setTimeout> | undefined;
            await new Promise<void>((r) => {
              wake = r;
              ping = setTimeout(r, PING_MS);
              ping.unref?.();
            });
            clearTimeout(ping);
            wake = null;
          }
        } finally {
          off();
          release();
        }
      },
      async () => release(),
    );
  };
}
