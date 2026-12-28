// Conclusión del día (rediseño 2026-12, entrega D): reúne las métricas de los últimos 31 días,
// calcula la cifra con @shared/logic/conclusion y, si hay IA, la redacta una vez por día
// (caché en kv «conclusion:<fecha>»). Sin IA o si falla, plantilla con las mismas cifras.

import { Hono } from 'hono';
import { z } from 'zod';
import { concluir, plantilla, type Conclusion, type DiaMetricas, type TextoConclusion } from '@shared/logic/conclusion';
import { clip, entryInterval, mergeIntervals, totalMs } from '@shared/logic/intervals';
import { addDays, dateRangeList, dayRange, isDateStr, minutesBetween, toDateStr, todayIn } from '@shared/time';
import type { AppContext } from './context';
import { runAi, type AiProvider } from './ai/provider';
import { computeDaily } from './routes/daily';

const DIAS_MEDIA = 30;
const MAX_IA_DIA = 3;

/** Métricas por día entre from y to (ambos incluidos). Un factor es null en todo el tramo si no hay ningún dato suyo. */
export function metricas(ctx: AppContext, from: string, to: string): DiaMetricas[] {
  const tz = ctx.timeZone();
  const now = ctx.now().getTime();
  const fechas = dateRangeList(from, to);
  const ini = new Date(dayRange(from, tz)[0]).toISOString();
  const fin = new Date(dayRange(to, tz)[1]).toISOString();

  const sueno = new Map<string, number>();
  for (const s of ctx.repos.sleep.list({ where: ['date BETWEEN ? AND ?'], params: [from, to] })) sueno.set(s.date, (sueno.get(s.date) ?? 0) + minutesBetween(s.bedTime, s.wakeTime));

  const entradas = ctx.repos.timeEntries.list({ where: ['project_id IS NOT NULL', 'start < ?', '("end" IS NULL OR "end" > ?)'], params: [fin, ini] });
  const unidos = mergeIntervals(entradas.map((e) => entryInterval(e, now)));

  const daily = computeDaily(ctx, from, to, now);
  const hayDaily = daily.tasks.length > 0 && daily.days.some((d) => d.done > 0);

  const sesiones = ctx.repos.sessions.list({ where: ['date BETWEEN ? AND ?'], params: [from, to] });
  const gym = new Set(sesiones.filter((s) => s.status === 'completada').map((s) => s.date));

  const hechas = new Map<string, number>();
  for (const t of ctx.repos.tasks.list({ where: ["status = 'completada'", 'completed_at IS NOT NULL', 'completed_at >= ?', 'completed_at < ?'], params: [ini, fin] })) {
    const d = toDateStr(new Date(t.completedAt!), tz);
    hechas.set(d, (hechas.get(d) ?? 0) + 1);
  }

  const animo = ctx.db.prepare('SELECT date, slot, mood, energy FROM mood_logs WHERE date BETWEEN ? AND ? ORDER BY date, slot').all(from, to) as { date: string; slot: string; mood: number; energy: number }[];

  return fechas.map((date) => {
    const logs = animo.filter((m) => m.date === date);
    const prom = (k: 'mood' | 'energy') => (logs.length ? logs.reduce((a, m) => a + m[k], 0) / logs.length : null);
    const dd = daily.days.find((d) => d.date === date);
    return {
      date,
      sueno: sueno.has(date) ? Math.round(sueno.get(date)!) : null,
      proyectos: entradas.length ? Math.round(totalMs(clip(unidos, dayRange(date, tz))) / 60_000) : null,
      daily: hayDaily && dd ? dd.done / daily.tasks.length : null,
      gimnasio: sesiones.length ? (gym.has(date) ? 1 : 0) : null,
      tareas: hechas.size ? (hechas.get(date) ?? 0) : null,
      animo: prom('mood'),
      energia: prom('energy'),
      franjas: logs.map((m) => ({ slot: m.slot, mood: m.mood, energy: m.energy })),
    };
  });
}

export function conclusionDe(ctx: AppContext, date: string): Conclusion {
  const ms = metricas(ctx, addDays(date, -DIAS_MEDIA), date);
  return concluir(ms.at(-1)!, ms.slice(0, -1));
}

const textoIa = z.object({ frase: z.string().min(1).max(300), bien: z.array(z.string().max(200)).max(3), probar: z.array(z.string().max(200)).max(2) });

const SISTEMA = [
  'Redactas en español la conclusión del día de Dani a partir SOLO de las cifras que te dan (ya calculadas por el servidor).',
  'No inventes datos ni causas: si «causa» es null, no atribuyas el resultado a nada. No menciones factores sin dato salvo para decir que faltan.',
  '«frase»: una o dos frases (máx. 300 caracteres) con la cifra y, si la hay, la causa. «bien»: hasta 3 cosas que salieron mejor que la media.',
  '«probar»: hasta 2 sugerencias concretas y amables para mañana, ligadas a los factores que restaron. Tono cercano, sin sermones.',
].join('\n');

const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['frase', 'bien', 'probar'],
  properties: { frase: { type: 'string' }, bien: { type: 'array', items: { type: 'string' } }, probar: { type: 'array', items: { type: 'string' } } },
};

type Cache = { firma: string; texto: TextoConclusion; llamadas: number };

/** Texto de la conclusión: de la caché, de la IA (máx. 3 veces por día si cambian las cifras) o de la plantilla. */
export async function redactar(ctx: AppContext, ai: AiProvider | null, c: Conclusion): Promise<TextoConclusion> {
  if (c.cifra === null || !ai) return plantilla(c);
  const clave = `conclusion:${c.date}`;
  const firma = JSON.stringify([c.cifra, c.factores.map((f) => [f.hoy, f.media])]);
  const cache = ctx.kv.get<Cache>(clave);
  if (cache?.firma === firma) return cache.texto;
  if ((cache?.llamadas ?? 0) >= MAX_IA_DIA) return plantilla(c);
  try {
    const out = await runAi(ctx, ai, {
      system: SISTEMA,
      messages: [{ role: 'user', content: JSON.stringify({ fecha: c.date, cifra: c.cifra, causa: c.causa, factores: c.factores, faltan: c.faltan, franjas: c.franjas }) }],
      jsonSchema: ESQUEMA,
      maxTokens: 600,
    });
    const r = textoIa.safeParse(JSON.parse(out));
    if (!r.success) return plantilla(c);
    const texto: TextoConclusion = { ...r.data, origen: 'ia' };
    ctx.kv.set(clave, { firma, texto, llamadas: (cache?.llamadas ?? 0) + 1 } satisfies Cache);
    return texto;
  } catch {
    return plantilla(c);
  }
}

export function conclusionRoutes(ctx: AppContext, ai: AiProvider | null): Hono {
  const app = new Hono();
  app.get('/conclusion', async (c) => {
    const q = c.req.query('date');
    const date = q && isDateStr(q) ? q : todayIn(ctx.timeZone(), ctx.now());
    const con = conclusionDe(ctx, date);
    return c.json({ ...con, texto: await redactar(ctx, ai, con) });
  });
  return app;
}
