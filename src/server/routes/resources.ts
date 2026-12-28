// Rutas CRUD genericas para las entidades del usuario, con validacion,
// herencia del indicador de demostracion y control de referencias.

import { Hono } from 'hono';
import type { SQLInputValue } from 'node:sqlite';
import type { ZodType } from 'zod';
import * as S from '@shared/schemas';
import { toBaseAmount } from '@shared/logic/nutrition';
import type { Food, Routine, Task } from '@shared/types';
import type { AppContext } from '../context';
import { TAREAS_SIN_ARCHIVADOS, type ResourceName } from '../db/tables';
import type { BaseRow } from '../db/repo';
import { ApiError, notFound, readJson, validate } from '../http';

type Row = BaseRow & Record<string, unknown>;

interface ResourceConfig {
  name: ResourceName;
  schema?: ZodType;
  /** Campos que fija el servidor: se conservan al editar y se inicializan al crear. */
  serverFields?: Record<string, unknown>;
  /** Filtro por rango de fechas: campo de fecha local o intervalo [start, end] ISO. */
  range?: { kind: 'date'; field: string } | { kind: 'interval'; start: string; end: string };
  filters?: string[];
  /** Oculta por defecto las filas de proyectos archivados (`?archivados=true` las incluye). */
  hideArchivedProjects?: boolean;
  /** Campos que no se envian en los listados (pesados y que la interfaz no usa). */
  omitInList?: string[];
  /** El hijo hereda el indicador de demostracion del padre y requiere que exista. */
  ownedBy?: { field: string; resource: ResourceName; optional?: boolean };
  /** Referencias a catalogos (alimentos, ejercicios) que pasan a ser datos reales al usarlos. */
  refs?: (data: Row) => { resource: ResourceName; id: string }[];
  beforeWrite?: (data: Row, existing: Row | undefined, ctx: AppContext) => void;
  /** Filas que no se pueden editar ni borrar desde la app (devuelve el motivo). */
  readOnly?: (row: Row) => string | false;
}

const routineRefs = (d: Row) =>
  ((d.exercises as Routine['exercises']) ?? []).map((e) => ({ resource: 'exercises' as const, id: e.exerciseId }));

export const RESOURCES: ResourceConfig[] = [
  { name: 'foods', schema: S.foodSchema },
  {
    name: 'meals',
    schema: S.mealEntrySchema,
    range: { kind: 'date', field: 'date' },
    refs: (d) => [{ resource: 'foods', id: d.foodId as string }],
    beforeWrite: (d, _e, ctx) => {
      const food = ctx.repos.foods.get(d.foodId as string);
      if (!food) throw new ApiError(400, 'El alimento no existe', { fields: { foodId: 'Alimento no encontrado' } });
      try {
        toBaseAmount(food as Food, d.quantity as number, d.unit as Food['basis']);
      } catch (err) {
        throw new ApiError(400, (err as Error).message, { fields: { unit: (err as Error).message } });
      }
    },
  },
  { name: 'nutritionGoals', schema: S.nutritionGoalSchema },
  {
    name: 'notes',
    schema: S.noteSchema,
    filters: ['projectId'],
    beforeWrite: (d, _e, ctx) => {
      if (d.projectId && !ctx.repos.projects.get(d.projectId as string)) {
        throw new ApiError(400, 'El proyecto no existe', { fields: { projectId: 'Proyecto no encontrado' } });
      }
    },
  },
  { name: 'bodyWeights', schema: S.bodyWeightSchema, range: { kind: 'date', field: 'date' } },
  { name: 'exercises', schema: S.exerciseSchema },
  {
    name: 'routines',
    schema: S.routineSchema,
    refs: routineRefs,
  },
  {
    name: 'sessions',
    schema: S.sessionSchema,
    range: { kind: 'date', field: 'date' },
    filters: ['routineId', 'status'],
  },
  {
    name: 'sets',
    schema: S.setLogSchema,
    filters: ['sessionId', 'exerciseId'],
    ownedBy: { field: 'sessionId', resource: 'sessions' },
    refs: (d) => [{ resource: 'exercises', id: d.exerciseId as string }],
  },
  { name: 'sleep', schema: S.sleepLogSchema, range: { kind: 'date', field: 'date' } },
  { name: 'projects', schema: S.projectSchema },
  {
    name: 'tasks',
    schema: S.taskSchema,
    range: { kind: 'date', field: 'dueDate' },
    filters: ['projectId', 'status'],
    hideArchivedProjects: true,
    serverFields: { completedAt: null },
    beforeWrite: (d, existing) => {
      const wasDone = (existing as Task | undefined)?.status === 'completada';
      if (d.status === 'completada' && !wasDone) d.completedAt = new Date().toISOString();
      if (d.status !== 'completada') d.completedAt = null;
    },
  },
  {
    name: 'events',
    schema: S.eventSchema,
    range: { kind: 'interval', start: 'start', end: 'end' },
    serverFields: { source: 'internal', externalId: null, url: null },
    readOnly: (row) => row.source !== 'internal' && 'Este evento viene de Google Calendar: edítalo allí y vuelve a sincronizar',
  },
  {
    name: 'timeEntries',
    schema: S.timeEntrySchema,
    range: { kind: 'interval', start: 'start', end: 'end' },
    filters: ['projectId', 'taskId', 'category', 'device'],
  },
  {
    name: 'accounts',
    schema: S.accountSchema,
    serverFields: { balanceOrigin: 'manual' },
    beforeWrite: (d, existing, ctx) => {
      if (d.mirrorOfAccountId) {
        if (existing && d.mirrorOfAccountId === existing.id) throw new ApiError(400, 'Una cuenta no puede reflejarse a sí misma');
        if (!ctx.repos.accounts.get(d.mirrorOfAccountId as string)) throw new ApiError(400, 'La cuenta reflejada no existe');
      }
    },
  },
  {
    name: 'transactions',
    schema: S.transactionSchema,
    range: { kind: 'date', field: 'date' },
    filters: ['accountId', 'type', 'category', 'status'],
    ownedBy: { field: 'accountId', resource: 'accounts' },
    serverFields: { origin: 'manual', externalId: null },
  },
  {
    name: 'scheduled',
    schema: S.scheduledOperationSchema,
    range: { kind: 'date', field: 'date' },
    ownedBy: { field: 'accountId', resource: 'accounts', optional: true },
  },
  // Solo lectura por esta via (se escriben desde integraciones o rutas especificas).
  { name: 'news', omitInList: ['content'] },
  { name: 'posts' },
  { name: 'videos' },
  { name: 'briefings', range: { kind: 'date', field: 'date' } },
  { name: 'emails', filters: ['archived', 'needsReply'] },
  { name: 'drafts', filters: ['emailId'] },
];

const BASE_KEYS = new Set(['id', 'isDemo', 'createdAt', 'updatedAt']);

function strip(row: Row | undefined, drop: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!row) return out;
  for (const [k, v] of Object.entries(row)) if (!BASE_KEYS.has(k) && !drop.includes(k)) out[k] = v;
  return out;
}

export function resourceRoutes(ctx: AppContext): Hono {
  const app = new Hono();

  for (const cfg of RESOURCES) {
    const repo = ctx.repos[cfg.name] as unknown as import('../db/repo').Repo<Row>;
    const base = `/${cfg.name}`;
    const serverKeys = Object.keys(cfg.serverFields ?? {});

    app.get(base, (c) => {
      const where: string[] = [];
      const params: SQLInputValue[] = [];
      const from = c.req.query('from');
      const to = c.req.query('to');
      if (cfg.range && (from || to)) {
        if (cfg.range.kind === 'date') {
          const col = repo.column(cfg.range.field);
          if (from) where.push(`${col} >= ?`), params.push(from);
          if (to) where.push(`${col} <= ?`), params.push(to);
        } else {
          // Solapamiento de intervalos; los abiertos (end NULL) siguen en curso.
          const s = repo.column(cfg.range.start);
          const e = repo.column(cfg.range.end);
          if (from) where.push(`(${e} IS NULL OR ${e} >= ?)`), params.push(from);
          if (to) where.push(`${s} < ?`), params.push(to);
        }
      }
      for (const f of cfg.filters ?? []) {
        const v = c.req.query(f);
        if (v === undefined) continue;
        const col = repo.column(f);
        if (v === 'null') where.push(`${col} IS NULL`);
        else if (v === 'true' || v === 'false') where.push(`${col} = ?`), params.push(v === 'true' ? 1 : 0);
        else where.push(`${col} = ?`), params.push(v);
      }
      if (cfg.hideArchivedProjects && c.req.query('archivados') !== 'true') where.push(TAREAS_SIN_ARCHIVADOS);
      const demo = c.req.query('demo');
      if (demo === 'false') where.push('is_demo = 0');
      const limit = Number(c.req.query('limit')) || undefined;
      const rows = repo.list({ where, params, limit: limit && Math.min(limit, 5000) });
      const omit = cfg.omitInList;
      return c.json(omit ? rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !omit.includes(k)))) : rows);
    });

    app.get(`${base}/:id`, (c) => {
      const row = repo.get(c.req.param('id'));
      if (!row) throw notFound();
      return c.json(row);
    });

    if (!cfg.schema) continue;
    const schema = cfg.schema;

    const write = (body: unknown, existing: Row | undefined): Row => {
      const merged = { ...strip(existing, serverKeys), ...(body as Record<string, unknown>) };
      for (const k of serverKeys) delete merged[k];
      const data = validate(schema, merged) as Row;
      for (const k of serverKeys) data[k] = existing ? existing[k] : cfg.serverFields![k];

      let isDemo = existing?.isDemo ?? false;
      if (cfg.ownedBy) {
        const parentId = data[cfg.ownedBy.field] as string | null;
        if (parentId) {
          const parent = (ctx.repos[cfg.ownedBy.resource] as unknown as { get(id: string): Row | undefined }).get(parentId);
          if (!parent) throw new ApiError(400, 'La entidad relacionada no existe', { fields: { [cfg.ownedBy.field]: 'No existe' } });
          if (!existing) isDemo = parent.isDemo;
          else if (parent.isDemo !== existing.isDemo)
            throw new ApiError(400, 'No se pueden mezclar datos de demostración y reales');
        } else if (!cfg.ownedBy.optional) throw new ApiError(400, 'Falta la entidad relacionada');
      }
      cfg.beforeWrite?.(data, existing, ctx);
      if (!isDemo) {
        for (const ref of cfg.refs?.(data) ?? []) {
          const r = ctx.repos[ref.resource] as unknown as import('../db/repo').Repo<Row>;
          const target = r.get(ref.id);
          if (!target) throw new ApiError(400, 'La entidad relacionada no existe');
          // Un elemento de catalogo de ejemplo que el usuario empieza a usar pasa a ser suyo.
          if (target.isDemo) r.update(ref.id, { isDemo: false } as Partial<Row>);
        }
      }
      return { ...data, isDemo } as Row;
    };

    app.post(base, async (c) => {
      const data = write(await readJson(c.req), undefined);
      return c.json(repo.insert(data), 201);
    });

    app.patch(`${base}/:id`, async (c) => {
      const existing = repo.get(c.req.param('id'));
      if (!existing) throw notFound();
      const locked = cfg.readOnly?.(existing);
      if (locked) throw new ApiError(409, locked);
      const { isDemo: _ignored, ...data } = write(await readJson(c.req), existing);
      return c.json(repo.update(existing.id, data));
    });

    app.delete(`${base}/:id`, (c) => {
      const existing = repo.get(c.req.param('id'));
      if (!existing) throw notFound();
      const locked = cfg.readOnly?.(existing);
      if (locked) throw new ApiError(409, locked);
      if (!repo.delete(existing.id)) throw notFound();
      return c.body(null, 204);
    });
  }

  return app;
}
