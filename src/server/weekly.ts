// Datos para las rutinas semanales que corren dentro de Claude: la plantilla del lunes
// (semana con sus eventos y tareas) y el repaso del viernes (completado, progreso y preparacion).

import type { Task } from '@shared/types';
import { addDays, startOfWeek, toDateStr, toTimeStr } from '@shared/time';
import { progressHistory } from '@shared/logic/projects';
import type { AppContext } from './context';
import { TAREAS_SIN_ARCHIVADOS } from './db/tables';
import { eventsOn, isImportantEvent, longDate } from './telegram/briefs';

const PR: Record<string, number> = { alta: 0, media: 1, baja: 2 };
const byDue = (a: Task, b: Task) =>
  (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') || (PR[a.priority] ?? 1) - (PR[b.priority] ?? 1);
const mark = (t: Task) => (t.priority === 'alta' ? '🔴 ' : '');
const open = (t: Task) => t.status === 'pendiente' || t.status === 'en_progreso';

function projectNames(ctx: AppContext): Map<string, string> {
  return new Map(ctx.repos.projects.list({ where: ['is_demo = 0'] }).map((p) => [p.id, p.name]));
}

/** Plantilla de la semana (lunes a domingo): eventos y tareas con fecha, y lo atrasado. */
export function buildWeekTemplate(ctx: AppContext, now: Date = ctx.now()): string {
  const tz = ctx.timeZone();
  const today = toDateStr(now, tz);
  const monday = startOfWeek(today);
  const projects = projectNames(ctx);
  const tasks = ctx.repos.tasks.list({ where: ['is_demo = 0', TAREAS_SIN_ARCHIVADOS] });
  const out: string[] = [`# Semana del ${longDate(monday)}`];

  const late = tasks.filter((t) => open(t) && t.dueDate !== null && t.dueDate < monday).sort(byDue);
  out.push('', '## ⏰ Atrasado de semanas anteriores', ...(late.length ? late.map((t) => `- ${mark(t)}${t.title} (era del ${t.dueDate})`) : ['- Nada atrasado. 👌']));

  for (let i = 0; i < 7; i++) {
    const day = addDays(monday, i);
    const events = eventsOn(ctx, day).filter((e) => !e.allDay);
    const allDay = eventsOn(ctx, day).filter((e) => e.allDay);
    const due = tasks.filter((t) => open(t) && t.dueDate === day).sort(byDue);
    out.push('', `## ${longDate(day)}${day === today ? ' (hoy)' : ''}`);
    for (const e of events) out.push(`- 📅 ${toTimeStr(new Date(e.start), tz)} ${isImportantEvent(e.title) ? '⭐ ' : ''}${e.title}`);
    for (const e of allDay) out.push(`- 📌 ${e.title}`);
    for (const t of due) out.push(`- ☐ ${t.dueTime ? t.dueTime + ' ' : ''}${mark(t)}${t.title}${t.projectId && projects.get(t.projectId) ? ` · ${projects.get(t.projectId)}` : ''}`);
    if (!events.length && !allDay.length && !due.length) out.push('- (libre)');
  }

  const undated = tasks.filter((t) => open(t) && t.dueDate === null && t.priority === 'alta');
  if (undated.length) out.push('', '## Importantes sin fecha', ...undated.map((t) => `- 🔴 ${t.title}${t.projectId && projects.get(t.projectId) ? ` · ${projects.get(t.projectId)}` : ''}`));
  return out.join('\n');
}

/** Repaso del viernes: completado, progreso por proyecto frente a la semana anterior y preparacion del lunes. */
export function buildWeekReview(ctx: AppContext, now: Date = ctx.now()): string {
  const tz = ctx.timeZone();
  const today = toDateStr(now, tz);
  const monday = startOfWeek(today);
  const lastWeek = addDays(today, -7);
  const dateOf = (iso: string) => toDateStr(new Date(iso), tz);
  const projects = ctx.repos.projects.list({ where: ['is_demo = 0', 'archived = 0'] });
  const tasks = ctx.repos.tasks.list({ where: ['is_demo = 0', TAREAS_SIN_ARCHIVADOS] });
  const out: string[] = [`# Repaso de la semana del ${longDate(monday)}`];

  const done = tasks.filter((t) => t.status === 'completada' && t.completedAt && dateOf(t.completedAt) >= monday && dateOf(t.completedAt) <= today);
  out.push('', `## ✅ Completado (${done.length})`);
  for (const p of [...projects, { id: '', name: 'Sin proyecto' }]) {
    const list = done.filter((t) => (t.projectId ?? '') === p.id);
    if (list.length) out.push(`- **${p.name}**: ${list.map((t) => t.title).join('; ')}`);
  }
  if (!done.length) out.push('- Nada marcado como completado esta semana.');

  out.push('', '## 📈 Progreso de proyectos (frente a la semana pasada)');
  let any = false;
  for (const p of projects) {
    const own = tasks.filter((t) => t.projectId === p.id);
    const [before, now_] = progressHistory(own, [lastWeek, today], dateOf);
    if (now_ === null || now_ === undefined) continue;
    any = true;
    const delta = before === null || before === undefined ? null : now_ - before;
    out.push(`- ${p.name}: ${Math.round(now_)} %` + (delta === null ? ' (proyecto nuevo)' : ` (${delta >= 0 ? '+' : ''}${delta.toFixed(1)} puntos)`));
  }
  if (!any) out.push('- Sin proyectos con tareas.');

  const nextMonday = addDays(monday, 7);
  const tue = addDays(nextMonday, 1);
  const prep = tasks.filter((t) => open(t) && t.dueDate !== null && t.dueDate <= tue).sort(byDue);
  const events = [nextMonday, tue].flatMap((d) => eventsOn(ctx, d).filter((e) => !e.allDay).map((e) => `- 📅 ${longDate(d)} ${toTimeStr(new Date(e.start), tz)} ${e.title}`));
  out.push('', '## 🧰 Para preparar antes del lunes', ...events, ...prep.map((t) => `- ☐ ${t.dueDate! < today ? '(atrasada) ' : t.dueDate! < nextMonday ? '(pendiente de esta semana) ' : ''}${mark(t)}${t.title}${t.dueDate! >= nextMonday ? ` (${longDate(t.dueDate!)})` : ''}`));
  if (!events.length && !prep.length) out.push('- Nada con fecha para lunes y martes.');
  return out.join('\n');
}
