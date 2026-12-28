// Ánimo y energía desde la web (rediseño 2026-12). Telegram usa las mismas funciones (telegram/animo.ts).

import { Hono } from 'hono';
import { z } from 'zod';
import { MOOD_SLOTS } from '@shared/logic/mood';
import { addDays, diffDays, isDateStr, todayIn } from '@shared/time';
import type { AppContext } from '../context';
import { deleteMood, listMood, saveMood } from '../mood';
import { ApiError, notFound, readJson, validate } from '../http';

const escala = z.number().int().min(1).max(5);
const putSchema = z.object({
  date: z.string().refine(isDateStr, 'Fecha AAAA-MM-DD'),
  slot: z.enum(MOOD_SLOTS),
  mood: escala,
  energy: escala,
});

export function moodRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get('/mood', (c) => {
    const to = c.req.query('to') ?? todayIn(ctx.timeZone());
    const from = c.req.query('from') ?? addDays(to, -6);
    if (!isDateStr(from) || !isDateStr(to)) throw new ApiError(400, 'Fechas AAAA-MM-DD');
    const n = diffDays(to, from);
    if (n < 0 || n > 400) throw new ApiError(400, 'El rango va de 1 a 400 días');
    return c.json(listMood(ctx, from, to));
  });

  app.put('/mood', async (c) => {
    const v = validate(putSchema, await readJson(c.req));
    return c.json(saveMood(ctx, { ...v, origin: 'web' }));
  });

  app.delete('/mood/:date/:slot', (c) => {
    const date = c.req.param('date');
    const slot = c.req.param('slot');
    if (!isDateStr(date) || !(MOOD_SLOTS as readonly string[]).includes(slot)) throw new ApiError(400, 'Fecha o franja no válidas');
    if (!deleteMood(ctx, date, slot as (typeof MOOD_SLOTS)[number])) throw notFound('Registro de ánimo');
    return c.body(null, 204);
  });

  return app;
}
