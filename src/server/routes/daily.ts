// Daily tasks (rediseño 2026-12): lista editable, casillas por día y reglas automáticas.

import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  AUTO_RULES,
  DAILY_SEED,
  autoDone,
  resolveCheck,
  type AutoData,
  type DailyDay,
  type DailyResponse,
  type DailyTask,
} from '@shared/logic/daily';
import { macrosFor } from '@shared/logic/nutrition';
import { durationInterval, durationSchema } from '@shared/logic/duration';
import { addDays, dateRangeList, dayRange, diffDays, isDateStr, todayIn } from '@shared/time';
import type { Food } from '@shared/types';
import type { AppContext } from '../context';
import { transaction } from '../db/db';
import { ApiError, notFound, readJson, validate } from '../http';

const MAX_DIAS = 400;
const SEMBRADO = 'dailySeeded';

const dateSchema = z.string().refine(isDateStr, 'Fecha AAAA-MM-DD');
const titleSchema = z.string().trim().min(1, 'Escribe un nombre').max(80);
const ruleSchema = z.enum(AUTO_RULES).nullable();
const createSchema = z.object({ title: titleSchema, autoRule: ruleSchema.optional() });
const patchSchema = z
  .object({ title: titleSchema, autoRule: ruleSchema, archived: z.boolean(), position: z.number().int().min(0).max(999) })
  .partial();
const checkSchema = z.object({ taskId: z.string().min(1), date: dateSchema, done: z.boolean().nullable() });

type Row = { id: string; title: string; auto_rule: string | null; position: number; archived: number };
const toTask = (r: Row): DailyTask => ({
  id: r.id,
  title: r.title,
  autoRule: (r.auto_rule as DailyTask['autoRule']) ?? null,
  position: r.position,
  archived: r.archived === 1,
});

function seedIfNeeded(ctx: AppContext): void {
  if (ctx.kv.get<boolean>(SEMBRADO)) return;
  transaction(ctx.db, () => {
    const n = (ctx.db.prepare('SELECT COUNT(*) AS n FROM daily_tasks').get() as { n: number }).n;
    if (n === 0) {
      const now = new Date().toISOString();
      const ins = ctx.db.prepare('INSERT INTO daily_tasks (id, title, auto_rule, position, archived, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)');
      DAILY_SEED.forEach((t, i) => ins.run(randomUUID(), t.title, t.autoRule, i, now, now));
    }
    ctx.kv.set(SEMBRADO, true);
  });
}

function getTask(ctx: AppContext, id: string): DailyTask | undefined {
  const r = ctx.db.prepare('SELECT * FROM daily_tasks WHERE id = ?').get(id) as Row | undefined;
  return r ? toTask(r) : undefined;
}

function acceptedPlans(ctx: AppContext, from: string, to: string): string[] {
  // La tabla day_plans llega con el Organizador (entrega D); hasta entonces no hay planes aceptados.
  const hay = ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'day_plans'").get();
  if (!hay) return [];
  return (ctx.db.prepare("SELECT date FROM day_plans WHERE status = 'aceptado' AND date BETWEEN ? AND ?").all(from, to) as { date: string }[]).map((r) => r.date);
}

/** Datos para las reglas automáticas entre dos fechas. */
export function autoData(ctx: AppContext, from: string, to: string, now = Date.now()): AutoData {
  const tz = ctx.timeZone();
  const start = new Date(dayRange(from, tz)[0]).toISOString();
  const end = new Date(dayRange(to, tz)[1]).toISOString();
  const sessions = ctx.repos.sessions.list({ where: ['date BETWEEN ? AND ?'], params: [from, to] });
  const timeEntries = ctx.repos.timeEntries.list({ where: ['project_id IS NOT NULL', 'start < ?', '("end" IS NULL OR "end" > ?)'], params: [end, start] });
  const meals = ctx.repos.meals.list({ where: ['date BETWEEN ? AND ?'], params: [from, to] });
  const foods = new Map<string, Food>();
  const protein: Record<string, number> = {};
  for (const m of meals) {
    let food = foods.get(m.foodId);
    if (!food) {
      food = ctx.repos.foods.get(m.foodId) as Food | undefined;
      if (!food) continue;
      foods.set(m.foodId, food);
    }
    try {
      protein[m.date] = (protein[m.date] ?? 0) + macrosFor(food, m.quantity, m.unit).protein;
    } catch {
      /* unidad incompatible: no suma */
    }
  }
  const sleep = ctx.repos.sleep.list({ where: ['date BETWEEN ? AND ?'], params: [from, addDays(to, 1)] });
  return { tz, now, sessions, timeEntries, protein, sleep, plans: acceptedPlans(ctx, from, to) };
}

/** Marca (true/false) o devuelve a automático (null) la casilla de un daily. La usan la web y el iPhone. */
export function marcarDaily(ctx: AppContext, taskId: string, date: string, done: boolean | null): void {
  if (done === null) {
    ctx.db.prepare('DELETE FROM daily_checks WHERE task_id = ? AND date = ?').run(taskId, date);
  } else {
    ctx.db
      .prepare('INSERT INTO daily_checks (task_id, date, done, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(task_id, date) DO UPDATE SET done = excluded.done, updated_at = excluded.updated_at')
      .run(taskId, date, done ? 1 : 0, new Date().toISOString());
  }
}

/** Tarea diaria activa (no archivada) o undefined. */
export function tareaDailyActiva(ctx: AppContext, id: string): DailyTask | undefined {
  const t = getTask(ctx, id);
  return t && !t.archived ? t : undefined;
}

export function computeDaily(ctx: AppContext, from: string, to: string, now = Date.now()): DailyResponse {
  seedIfNeeded(ctx);
  const tasks = (ctx.db.prepare('SELECT * FROM daily_tasks WHERE archived = 0 ORDER BY position, created_at').all() as Row[]).map(toTask);
  const manual = new Map<string, boolean>();
  for (const r of ctx.db.prepare('SELECT task_id, date, done FROM daily_checks WHERE date BETWEEN ? AND ?').all(from, to) as { task_id: string; date: string; done: number }[]) {
    manual.set(`${r.task_id}|${r.date}`, r.done === 1);
  }
  const data = tasks.some((t) => t.autoRule) ? autoData(ctx, from, to, now) : null;
  const days: DailyDay[] = dateRangeList(from, to).map((date) => {
    const checks: DailyDay['checks'] = {};
    let done = 0;
    for (const t of tasks) {
      const m = manual.get(`${t.id}|${date}`);
      const auto = t.autoRule && data ? autoDone(t.autoRule, date, data) : null;
      const cell = resolveCheck(m === undefined ? undefined : { done: m }, auto);
      checks[t.id] = cell;
      if (cell.done) done++;
    }
    return { date, checks, done };
  });
  return { tasks, days };
}

export function dailyRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  app.get('/daily', (c) => {
    const today = todayIn(ctx.timeZone());
    const to = c.req.query('to') ?? today;
    const from = c.req.query('from') ?? addDays(to, -13);
    if (!isDateStr(from) || !isDateStr(to)) throw new ApiError(400, 'Fechas AAAA-MM-DD');
    const n = diffDays(to, from);
    if (n < 0 || n >= MAX_DIAS) throw new ApiError(400, `El rango va de 1 a ${MAX_DIAS} días`);
    return c.json(computeDaily(ctx, from, to));
  });

  app.put('/daily/check', async (c) => {
    const data = validate(checkSchema, await readJson(c.req));
    if (!getTask(ctx, data.taskId)) throw notFound('Tarea diaria');
    marcarDaily(ctx, data.taskId, data.date, data.done);
    return c.json({ ok: true });
  });

  app.post('/daily/tasks', async (c) => {
    seedIfNeeded(ctx);
    const data = validate(createSchema, await readJson(c.req));
    const now = new Date().toISOString();
    const id = randomUUID();
    const pos = (ctx.db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS p FROM daily_tasks').get() as { p: number }).p;
    ctx.db
      .prepare('INSERT INTO daily_tasks (id, title, auto_rule, position, archived, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .run(id, data.title, data.autoRule ?? null, pos, now, now);
    return c.json(getTask(ctx, id), 201);
  });

  app.patch('/daily/tasks/:id', async (c) => {
    const id = c.req.param('id');
    const cur = getTask(ctx, id);
    if (!cur) throw notFound('Tarea diaria');
    const p = validate(patchSchema, await readJson(c.req));
    const next = { ...cur, ...p };
    ctx.db
      .prepare('UPDATE daily_tasks SET title = ?, auto_rule = ?, archived = ?, position = ?, updated_at = ? WHERE id = ?')
      .run(next.title, next.autoRule, next.archived ? 1 : 0, next.position, new Date().toISOString(), id);
    return c.json(getTask(ctx, id));
  });

  app.delete('/daily/tasks/:id', (c) => {
    const r = ctx.db.prepare('DELETE FROM daily_tasks WHERE id = ?').run(c.req.param('id'));
    if (!r.changes) throw notFound('Tarea diaria');
    return c.body(null, 204);
  });

  // Duración al completar una tarea: un registro de tiempo que termina ahora (se deshace borrándolo).
  app.post('/tasks/:id/duration', async (c) => {
    const task = ctx.repos.tasks.get(c.req.param('id'));
    if (!task) throw notFound('Tarea');
    const { minutes } = validate(durationSchema, await readJson(c.req));
    const entry = ctx.repos.timeEntries.insert({
      ...durationInterval(minutes, Date.now()),
      category: 'trabajo',
      projectId: task.projectId,
      taskId: task.id,
      device: null,
      app: null,
      origin: 'duracion',
      note: null,
    });
    return c.json(entry, 201);
  });

  return app;
}
