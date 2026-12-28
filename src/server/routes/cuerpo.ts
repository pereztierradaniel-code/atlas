// Series por grupo muscular para el cuerpo humano (rediseño 2026-12, DISENO §5.5).

import { Hono } from 'hono';
import { seriesPorMusculo } from '@shared/logic/muscles';
import { addDays, diffDays, isDateStr, todayIn } from '@shared/time';
import type { AppContext } from '../context';
import { ApiError } from '../http';

export function cuerpoRoutes(ctx: AppContext): Hono {
  const app = new Hono();
  app.get('/gym/muscles', (c) => {
    const to = c.req.query('to') ?? todayIn(ctx.timeZone());
    const from = c.req.query('from') ?? addDays(to, -6);
    if (!isDateStr(from) || !isDateStr(to)) throw new ApiError(400, 'Fechas AAAA-MM-DD');
    const n = diffDays(to, from);
    if (n < 0 || n > 400) throw new ApiError(400, 'El rango va de 1 a 400 días');
    const sesiones = ctx.repos.sessions.list({ where: ['date BETWEEN ? AND ?'], params: [from, to] });
    const ids = sesiones.map((s) => s.id);
    const sets = ids.length ? ctx.repos.sets.list({ where: [`session_id IN (${ids.map(() => '?').join(',')})`], params: ids }) : [];
    const exercises = new Map(ctx.repos.exercises.list().map((e) => [e.id, e]));
    return c.json({ from, to, sesiones: sesiones.length, ...seriesPorMusculo(sets, exercises) });
  });
  return app;
}
