// Datos reales para la pantalla Atlas: tareas y eventos de hoy, proyectos y estado de subagentes.
// Funcion pura sobre el contexto (sin IA); los datos demo se excluyen.

import type { AtlasAgent, AtlasEvent, AtlasFallo, AtlasProject, AtlasSnapshot, AtlasTask } from '@shared/atlas';
import type { Priority } from '@shared/types';
import { projectProgress } from '@shared/logic/projects';
import { toDateStr, toTimeStr } from '@shared/time';
import type { AppContext } from './context';
import { TAREAS_SIN_ARCHIVADOS } from './db/tables';
import { eventsOn } from './telegram/briefs';
import { agentesDeOficina, avisosPendientes } from './oficina/avisos';
import type { OfficeState } from '@shared/oficina';
import type { TerminalesEstado } from '@shared/terminales';

/** Un agente deja de mostrarse si no se ha reportado en este tiempo (por si se cierra sin avisar). */
export const AGENT_TTL_MS = 3 * 60_000;
const AGENTS_KEY = 'atlasAgents';

interface StoredAgent extends AtlasAgent {
  updatedAt: string;
}

function readAgents(ctx: AppContext): StoredAgent[] {
  const raw = ctx.kv.get<StoredAgent[]>(AGENTS_KEY);
  return Array.isArray(raw) ? raw.filter((a) => a && typeof a.id === 'string' && typeof a.updatedAt === 'string') : [];
}

/** Registra o actualiza un agente en marcha. Lo usan los scripts/hooks de Claude Code, Codex, etc. */
export function reportAgent(ctx: AppContext, agent: AtlasAgent, now: Date = ctx.now()): void {
  const keep = readAgents(ctx).filter((a) => a.id !== agent.id && now.getTime() - Date.parse(a.updatedAt) < AGENT_TTL_MS);
  ctx.kv.set(AGENTS_KEY, [...keep, { id: agent.id.slice(0, 60), name: agent.name.slice(0, 40), task: agent.task.slice(0, 160), updatedAt: now.toISOString() }].slice(-12));
}

/** Quita un agente cuando termina. */
export function removeAgent(ctx: AppContext, id: string): void {
  ctx.kv.set(AGENTS_KEY, readAgents(ctx).filter((a) => a.id !== id));
}

const RANK: Record<Priority, number> = { alta: 0, media: 1, baja: 2 };

/** `office` = la oficina de subagentes, si está montada: sus trabajadores ocupados salen como agentes. */
export function buildAtlasSnapshot(
  ctx: AppContext,
  now: Date = ctx.now(),
  office?: { state(): OfficeState } | null,
  terminales?: { state(): TerminalesEstado } | null,
): AtlasSnapshot {
  const tz = ctx.timeZone();
  const today = toDateStr(now, tz);
  const all = ctx.repos.tasks.list({ where: ['is_demo = 0', TAREAS_SIN_ARCHIVADOS] });

  const open = (s: string) => s === 'pendiente' || s === 'en_progreso';
  const dueToday = all.filter((t) => t.dueDate === today && t.status !== 'cancelada');
  const late = all.filter((t) => t.dueDate !== null && t.dueDate < today && open(t.status));

  const toTask = (t: (typeof all)[number]): AtlasTask => ({
    id: t.id,
    title: t.title,
    date: t.dueDate,
    time: t.dueTime,
    priority: t.priority,
    done: t.status === 'completada',
    late: t.dueDate !== null && t.dueDate < today && open(t.status),
  });
  const order = (a: AtlasTask, b: AtlasTask) =>
    Number(a.done) - Number(b.done) ||
    Number(b.late) - Number(a.late) ||
    (a.time ?? '99:99').localeCompare(b.time ?? '99:99') ||
    RANK[a.priority] - RANK[b.priority] ||
    a.title.localeCompare(b.title);
  // Hoy (para el contador y «lo siguiente»): atrasadas y las de hoy.
  const todayTasks = [...late, ...dueToday].map(toTask).sort(order);

  // Lista del panel (3 huecos): primero las que están en progreso (sea cual sea su fecha);
  // después las pendientes más próximas de hoy en adelante; y, si faltan, las de más prioridad sin fecha.
  const TASK_SLOTS = 3;
  const byDate = (a: AtlasTask, b: AtlasTask) =>
    (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.time ?? '99:99').localeCompare(b.time ?? '99:99') || RANK[a.priority] - RANK[b.priority] || a.title.localeCompare(b.title);
  const byPriority = (a: AtlasTask, b: AtlasTask) => RANK[a.priority] - RANK[b.priority] || byDate(a, b);
  const inProgress = all.filter((t) => t.status === 'en_progreso').map(toTask).sort(byPriority);
  const pendientes = all.filter((t) => t.status === 'pendiente');
  const dated = pendientes.filter((t) => t.dueDate !== null && t.dueDate >= today).map(toTask).sort(byDate);
  const undated = pendientes.filter((t) => t.dueDate === null).map(toTask).sort(byPriority);
  const tasks = [...inProgress, ...dated, ...undated].slice(0, TASK_SLOTS);

  const events: AtlasEvent[] = eventsOn(ctx, today).map((e) => ({
    id: e.id,
    title: e.title,
    time: e.allDay ? null : toTimeStr(new Date(e.start), tz),
  }));

  const byProject = new Map<string, typeof all>();
  for (const t of all) if (t.projectId) byProject.set(t.projectId, [...(byProject.get(t.projectId) ?? []), t]);
  const projects: AtlasProject[] = ctx.repos.projects
    .list({ where: ['is_demo = 0', 'archived = 0'] })
    .map((p) => ({ id: p.id, name: p.name, color: p.color, pct: Math.round(projectProgress(byProject.get(p.id) ?? []) ?? 0) }))
    .sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name));

  const nowHm = toTimeStr(now, tz);
  const upcoming = [
    ...events.filter((e) => e.time && e.time >= nowHm).map((e) => ({ time: e.time!, label: `${e.time} ${e.title}` })),
    ...todayTasks.filter((t) => !t.done && !t.late && t.time && t.time >= nowHm).map((t) => ({ time: t.time!, label: `${t.time} ${t.title}` })),
  ].sort((a, b) => a.time.localeCompare(b.time));

  const todays = todayTasks.filter((t) => !t.late);
  return {
    today,
    userName: ctx.settings().userName,
    tasks,
    events,
    projects,
    stats: { done: todays.filter((t) => t.done).length, total: todays.length, next: upcoming[0]?.label ?? null },
    agents: [
      ...(office ? agentesDeOficina(office.state()) : []),
      ...readAgents(ctx)
        .filter((a) => now.getTime() - Date.parse(a.updatedAt) < AGENT_TTL_MS)
        .map(({ id, name, task }) => ({ id, name, task })),
    ],
    avisos: avisosPendientes(ctx, now),
    fallos: fallosActivos(office?.state() ?? null, terminales?.state() ?? null),
  };
}

/**
 * Fallos activos: trabajadores de la oficina en error, pisos con el chat en error y terminales fallidas.
 * Las terminales «perdidas» no cuentan: lo son todas tras reiniciar el servidor y no son un fallo del trabajo.
 */
export function fallosActivos(office: OfficeState | null, terminales: TerminalesEstado | null): AtlasFallo[] {
  const out: AtlasFallo[] = [];
  for (const f of office?.floors ?? []) {
    for (const w of f.actividad?.workers ?? []) {
      if (w.estado === 'error') out.push({ id: `oficina:${f.id}:${w.id}`, texto: `${w.nombre} (${f.nombre}) ha dejado de trabajar por un error` });
    }
    if (f.chat?.status === 'error') out.push({ id: `oficina:${f.id}`, texto: `El chat de ${f.nombre} ha dado un error` });
  }
  for (const t of terminales?.sesiones ?? []) {
    if (t.estado === 'fallida') out.push({ id: `terminal:${t.id}`, texto: `La terminal «${t.nombre}» ha fallado` });
  }
  return out;
}
