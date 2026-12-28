// Resumen automatico antes de cada reunion: cualquier evento cuyo titulo contenga "reunion"
// (con o sin tilde, en mayusculas o no). Busca el proyecto cuyo nombre aparece en el titulo y
// junta la seccion "Pendiente para la proxima" de la ultima nota de Reuniones/ del segundo
// cerebro con las tareas abiertas de ese proyecto. Solo lee; sin IA.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CalendarEvent, Project } from '@shared/types';
import { toTimeStr } from '@shared/time';
import { carpetasDeProyectos } from '../cerebro-carpetas';
import type { AppContext } from '../context';
import { TAREAS_SIN_ARCHIVADOS } from '../db/tables';
import { longDate } from './briefs';

/** Minutos antes de la reunion a los que sale el resumen. */
export const MEETING_BRIEF_MINUTES = 90;
const MAX_ITEMS = 4;

/** Sin tildes, en minusculas y sin signos: para comparar nombres. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const cutLine = (s: string, max = 120) => (s.length <= max ? s : s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…');

/** Proyecto cuyo nombre aparece en el titulo del evento (el nombre mas largo gana). */
export function projectForMeeting(ctx: AppContext, title: string): Project | null {
  const t = plain(title);
  const hits = ctx.repos.projects
    .list({ where: ['is_demo = 0', 'archived = 0'] })
    .filter((p) => plain(p.name).length >= 3 && t.includes(plain(p.name)));
  return hits.sort((a, b) => plain(b.name).length - plain(a.name).length)[0] ?? null;
}

/** Lineas de la seccion "Pendiente para la proxima" de una nota (hasta el siguiente encabezado). */
export function pendingSection(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s*pendiente para la pr[oó]xima/i.test(l.trim()));
  if (start < 0) return [];
  const out: string[] = [];
  for (const raw of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(raw.trim())) break;
    const line = raw.replace(/^\s*(?:[-*+]|\d+[.)])\s*(?:\[[ xX]\]\s*)?/, '').trim();
    if (line) out.push(line);
  }
  return out;
}

/**
 * Ultima nota de Reuniones/ del proyecto (por nombre: empiezan por la fecha). La carpeta del proyecto es la que
 * se llama como el o, si se renombro (p. ej. «Hotel Demo»), la que lleva dentro su nota indice `Hotel.md`.
 */
export function lastMeetingNote(vaultPath: string, projectName: string): { name: string; content: string } | null {
  const target = plain(projectName);
  const notes: { file: string; path: string }[] = [];
  for (const folder of carpetasDeProyectos(vaultPath, 3)) {
    const isProject =
      plain(folder.nombre) === target || folder.entradas.some((d) => d.isFile() && /\.md$/i.test(d.name) && plain(d.name.slice(0, -3)) === target);
    const meetings = isProject ? folder.entradas.find((d) => d.isDirectory() && d.name === 'Reuniones') : undefined;
    if (!meetings) continue;
    const dir = join(vaultPath, ...folder.rel.split('/'), meetings.name);
    for (const file of readdirSync(dir)) if (file.toLowerCase().endsWith('.md')) notes.push({ file, path: join(dir, file) });
  }
  const last = notes.sort((a, b) => a.file.localeCompare(b.file)).at(-1);
  return last ? { name: last.file.replace(/\.md$/i, ''), content: readFileSync(last.path, 'utf8') } : null;
}

export function meetingBrief(ctx: AppContext, event: CalendarEvent, now: Date): string {
  const tz = ctx.timeZone();
  const mins = Math.round((Date.parse(event.start) - now.getTime()) / 60_000);
  const lines = [`🗓️ En ${mins} min (${toTimeStr(new Date(event.start), tz)}): ${event.title}`];

  const project = projectForMeeting(ctx, event.title);
  if (!project) return lines.join('\n');

  let note: ReturnType<typeof lastMeetingNote> = null;
  try {
    note = lastMeetingNote(ctx.config.vaultPath, project.name);
  } catch {
    /* nota ilegible o carpeta inaccesible: el aviso sale igualmente, sin ese bloque */
  }
  if (note) {
    const pending = pendingSection(note.content);
    if (pending.length) {
      lines.push(`📝 Pendiente de la última reunión (${note.name}):`);
      lines.push(...pending.slice(0, MAX_ITEMS).map((l) => `· ${cutLine(l)}`));
      if (pending.length > MAX_ITEMS) lines.push(`· y ${pending.length - MAX_ITEMS} más`);
    } else {
      lines.push(`📝 Última nota: ${note.name} (sin sección «Pendiente para la próxima»).`);
    }
  } else {
    lines.push('📝 Aún no hay notas de reuniones de este proyecto.');
  }

  const tasks = ctx.repos.tasks
    .list({ where: ['is_demo = 0', TAREAS_SIN_ARCHIVADOS, 'project_id = ?', "status IN ('pendiente','en_progreso')"], params: [project.id], orderBy: 'due_date' })
    .slice(0, MAX_ITEMS);
  if (tasks.length) {
    lines.push(`✅ Tareas abiertas de ${project.name}:`);
    lines.push(...tasks.map((t) => `· ${cutLine(t.title, 80)}${t.dueDate ? ` (${longDate(t.dueDate)})` : ''}`));
  }
  return lines.join('\n');
}
