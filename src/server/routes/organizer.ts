// Rutas del organizador del día (rediseño 2026-12, entrega D).

import { Hono } from 'hono';
import { z } from 'zod';
import { addDays, dateRangeList, isDateStr, todayIn } from '@shared/time';
import type { AppContext } from '../context';
import type { AiProvider } from '../ai/provider';
import { readJson, validate } from '../http';
import { aceptar, deshacer, enviarCola, entradaDelDia, estadoDelDia, eventosDelDia, getPlan, listEnvios, listPlans, modificar, proponer, porClaude, type CalendarWriter } from '../organizer';

const dateSchema = z.string().refine(isDateStr, 'Fecha AAAA-MM-DD');
const nivel = z.number().int().min(1).max(5);
const proponerSchema = z.object({ date: dateSchema, energia: nivel, animo: nivel, imprevistoMin: z.number().int().min(0).max(240).default(0), usarIa: z.boolean().optional() });
const fechaSchema = z.object({ date: dateSchema });
const hora = z.string().regex(/^\d{2}:\d{2}$/, 'Hora HH:MM');
const modificarSchema = z.object({
  date: dateSchema,
  bloques: z.array(z.object({ taskId: z.string().min(1).max(64), start: hora, end: hora })).max(60),
  aplazadas: z.array(z.string().min(1).max(64)).max(60),
});

export function organizerRoutes(ctx: AppContext, ai: AiProvider | null, writer: CalendarWriter = porClaude): Hono {
  const app = new Hono();
  const hoy = () => todayIn(ctx.timeZone(), ctx.now());
  const fecha = (v: string | undefined) => (v && isDateStr(v) ? v : hoy());
  const estado = (date: string) => ({ date, plan: getPlan(ctx, date), envios: listEnvios(ctx, date), escrituraActiva: writer.activo, escrituraDiferida: !!writer.diferido });

  app.get('/organizer', (c) => {
    const date = fecha(c.req.query('date'));
    const e = entradaDelDia(ctx, date, { ...estadoDelDia(ctx, date), imprevistoMin: 0 });
    return c.json({ ...estado(date), sugerido: estadoDelDia(ctx, date), eventos: e.eventos, tareas: e.tareas, conIa: !!ai });
  });

  app.post('/organizer/propose', async (c) => {
    const v = validate(proponerSchema, await readJson(c.req));
    await proponer(ctx, ai, v.date, v);
    return c.json(estado(v.date));
  });

  app.put('/organizer/plan', async (c) => {
    const v = validate(modificarSchema, await readJson(c.req));
    modificar(ctx, v.date, v.bloques, v.aplazadas);
    return c.json(estado(v.date));
  });

  app.post('/organizer/accept', async (c) => {
    const { date } = validate(fechaSchema, await readJson(c.req));
    await aceptar(ctx, writer, date);
    return c.json(estado(date));
  });

  app.post('/organizer/retry', async (c) => {
    const { date } = validate(fechaSchema, await readJson(c.req));
    if (getPlan(ctx, date)?.status === 'aceptado') await enviarCola(ctx, writer, date);
    return c.json(estado(date));
  });

  app.post('/organizer/undo', async (c) => {
    const { date } = validate(fechaSchema, await readJson(c.req));
    await deshacer(ctx, writer, date);
    return c.json(estado(date));
  });

  // Vista semanal: lunes a domingo con el plan aceptado (o propuesto) y, si no hay, los eventos.
  app.get('/organizer/week', (c) => {
    const from = fecha(c.req.query('from'));
    const to = addDays(from, 6);
    const planes = new Map(listPlans(ctx, from, to).map((p) => [p.date, p]));
    return c.json({
      from,
      days: dateRangeList(from, to).map((date) => {
        const p = planes.get(date);
        return p
          ? { date, status: p.status, bloques: p.plan.despues }
          : { date, status: null, bloques: eventosDelDia(ctx, date).map((e) => ({ ...e, fijo: true, taskId: null })) };
      }),
    });
  });

  return app;
}
