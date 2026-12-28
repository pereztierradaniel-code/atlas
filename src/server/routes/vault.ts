// Rutas del apartado Cerebro: la boveda de Obsidian en solo lectura.

import { Hono } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import type { AppContext } from '../context';
import { ApiError } from '../http';
import { listNotes, readNote, searchNotes, vaultGraph } from '../vault';
import { activityFeed, type SpiderEvent } from '../vault-activity';

/** Cada cuanto se envia un comentario para que proxies y navegador no cierren la conexion. */
const PING_MS = 25_000;
/** Escrituras pendientes por cliente; las que pasan de aqui se descartan. */
const MAX_PENDING = 200;
/** Conexiones SSE de actividad abiertas a la vez en todo el servidor. */
const MAX_STREAMS = 20;
let openStreams = 0;

export function vaultRoutes(ctx: AppContext): Hono {
  const app = new Hono();
  const root = () => ctx.config.vaultPath;
  const exclude = () => ctx.config.vaultExclude;

  app.get('/vault/notes', async (c) => c.json({ notes: await listNotes(root(), exclude()) }));

  // Solo las cifras (panel de Atlas): notas y enlaces entre notas que existen.
  app.get('/vault/stats', async (c) => {
    const { notes } = await vaultGraph(root(), exclude());
    return c.json({ notes: notes.length, links: notes.reduce((s, n) => s + n.links.length, 0) });
  });

  app.get('/vault/graph', async (c) => c.json(await vaultGraph(root(), exclude())));

  app.get('/vault/note', async (c) => {
    const path = c.req.query('path');
    if (!path) throw new ApiError(400, 'Falta la ruta de la nota');
    return c.json(await readNote(root(), path, exclude()));
  });

  app.get('/vault/search', async (c) => {
    const q = c.req.query('q') ?? '';
    if (q.length > 200) throw new ApiError(400, 'La búsqueda es demasiado larga');
    return c.json({ hits: await searchNotes(root(), q, exclude()) });
  });

  // Actividad de la arana en tiempo real (SSE): historial al conectar y un evento por linea nueva.
  app.get('/vault/activity', (c) => {
    // Limite global de conexiones abiertas: cada una mantiene un stream y una suscripcion.
    if (openStreams >= MAX_STREAMS) return c.json({ error: 'Demasiadas conexiones de actividad abiertas' }, 503);
    openStreams++;
    let released = false;
    const release = () => {
      if (!released) openStreams--;
      released = true;
    };
    return streamSSE(c, async (stream) => {
      try {
        await followActivity(stream, c.req.raw.signal);
      } finally {
        release();
      }
    });
  });

  /** Envia el historial y despues cada evento nuevo hasta que el cliente se va. */
  async function followActivity(stream: SSEStreamingApi, signal: AbortSignal | undefined) {
    const feed = activityFeed(ctx.config.vaultActivityPath);
    let done!: () => void;
    const closed = new Promise<void>((r) => (done = r));
    stream.onAbort(done);
    signal?.addEventListener('abort', done);
    // Las escrituras van en cola, en orden. Si el cliente no lee, la cola no crece sin limite.
    let queue: Promise<unknown> = Promise.resolve();
    let pending = 0;
    const enqueue = (write: () => Promise<unknown>) => {
      if (pending >= MAX_PENDING) return;
      pending++;
      queue = queue
        .then(() => (stream.aborted ? undefined : write()))
        .catch(done)
        .finally(() => pending--);
    };
    const send = (event: string, data: unknown) => enqueue(() => stream.writeSSE({ event, data: JSON.stringify(data) }));
    // Hasta enviar el historial, los eventos nuevos esperan aqui (y se omiten si ya van en el).
    let live = false;
    const early: SpiderEvent[] = [];
    const unsubscribe = feed.subscribe((ev: SpiderEvent) => (live ? send('spider', ev) : early.push(ev)));
    const ping = setInterval(() => enqueue(() => stream.write(': ping\n\n')), PING_MS);
    try {
      await Promise.race([feed.ready(), closed]);
      const backlog = feed.recent(30);
      send('backlog', backlog);
      live = true;
      for (const ev of early) if (!backlog.includes(ev)) send('spider', ev);
      await closed;
    } finally {
      clearInterval(ping);
      unsubscribe();
    }
  }

  return app;
}
