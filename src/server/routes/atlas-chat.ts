// Rutas del chat de Atlas con el motor de Claude. Todas pasan por el inicio de sesion del dashboard.

import { Hono } from 'hono';
import { z } from 'zod';
import { ApiError } from '../http';
import { EngineBusyError, type AtlasMotor } from '../engine/engine';
import { liveStateHandler } from './live-state';

const MAX_STREAMS = 4;

/** Igual que MAX_TEXT del motor OpenRouter: caben los prompts largos que Dani pega para delegar. */
const MAX_TEXTO = 20_000;

const sendSchema = z.object({ text: z.string().trim().min(1).max(MAX_TEXTO) });
const permissionSchema = z.object({ id: z.string().min(1).max(64), allow: z.boolean() });

async function body<T>(raw: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await raw.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, 'Datos no válidos');
  return parsed.data;
}

export function atlasChatRoutes(engine: AtlasMotor): Hono {
  const app = new Hono();

  app.get('/atlas/chat', (c) => c.json(engine.state()));

  app.post('/atlas/chat', async (c) => {
    const { text } = await body(c.req.raw, sendSchema);
    // La respuesta llega por el flujo en vivo; aqui solo se acepta el mensaje.
    if (engine.busy) throw new ApiError(409, new EngineBusyError().message);
    engine.send(text).catch(() => undefined); // los errores se ven en el estado del chat
    return c.json({ ok: true }, 202);
  });

  app.post('/atlas/chat/permission', async (c) => {
    const { id, allow } = await body(c.req.raw, permissionSchema);
    if (!engine.answer(id, allow)) throw new ApiError(404, 'Ese permiso ya no está pendiente');
    return c.json({ ok: true });
  });

  app.post('/atlas/chat/stop', async (c) => {
    await engine.stop();
    return c.json({ ok: true });
  });

  app.post('/atlas/chat/reset', (c) => {
    engine.reset();
    return c.json({ ok: true });
  });

  app.get('/atlas/chat/stream', liveStateHandler(engine, MAX_STREAMS));

  return app;
}
