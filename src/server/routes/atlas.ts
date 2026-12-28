// Rutas de la pantalla Atlas: foto de los datos de hoy y flujo en vivo (SSE).

import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { AppContext } from '../context';
import { buildAtlasSnapshot } from '../atlas';
import { saldoAtlas } from '../atlas-saldo';
import { marcarVisto } from '../oficina/avisos';
import type { OfficeState } from '@shared/oficina';
import type { TerminalesEstado } from '@shared/terminales';

const POLL_MS = 5_000;
const MAX_STREAMS = 4;
let openStreams = 0;

export function atlasRoutes(
  ctx: AppContext,
  pollMs = POLL_MS,
  office: { state(): OfficeState } | null = null,
  terminales: (() => { state(): TerminalesEstado } | null) | null = null,
): Hono {
  const app = new Hono();
  // `terminales` es una función: el gestor se crea después de montar esta ruta en app.ts.
  const snapshot = () => buildAtlasSnapshot(ctx, ctx.now(), office, terminales?.() ?? null);

  app.get('/atlas/today', (c) => c.json(snapshot()));
  app.get('/atlas/saldo', (c) => c.json(saldoAtlas(ctx)));

  // Dani ha visto un aviso de la oficina (o todos con «todos»): deja de salir en el panel.
  app.post('/atlas/avisos/:id/visto', (c) => {
    const id = c.req.param('id');
    if (id !== 'todos' && !/^[0-9a-f-]{36}$/i.test(id)) return c.json({ error: 'Aviso no válido' }, 400);
    return marcarVisto(ctx, id === 'todos' ? null : id) ? c.json({ ok: true }) : c.json({ error: 'Aviso no encontrado' }, 404);
  });

  // Envia la foto al conectar y despues solo cuando cambia (consulta cada pocos segundos).
  app.get('/atlas/stream', (c) => {
    if (openStreams >= MAX_STREAMS) return c.json({ error: 'Demasiadas conexiones abiertas' }, 429);
    openStreams++;
    let released = false;
    const release = () => {
      if (!released) openStreams--;
      released = true;
    };
    const signal = c.req.raw.signal;
    return streamSSE(c, async (stream) => {
      try {
        let last = '';
        while (!signal.aborted && !stream.aborted) {
          const data = JSON.stringify(snapshot());
          if (data !== last) {
            last = data;
            await stream.writeSSE({ event: 'snapshot', data });
          } else {
            await stream.writeSSE({ event: 'ping', data: '' });
          }
          await stream.sleep(pollMs);
        }
      } finally {
        release();
      }
    }, async () => release());
  });

  return app;
}
