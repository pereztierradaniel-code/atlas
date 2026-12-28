// Mensajes de Telegram generados a partir de los datos de PersonalOS (sin IA: usa los
// resumenes y prioridades que ya estan guardados). Funciones puras sobre el contexto.

import type { CalendarEvent, Email, NewsItem, Task } from '@shared/types';
import { addDays, dayRange, toDateStr, toTimeStr, zonedToUtc, diffDays } from '@shared/time';
import type { AppContext } from '../context';
import { TAREAS_SIN_ARCHIVADOS } from '../db/tables';

const MAX_LIST = 6;
const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const PRIORITY_RANK: Record<string, number> = { alta: 0, media: 1, baja: 2 };

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Recorta por palabras y anade puntos suspensivos solo si hubo corte. */
function cut(s: string, max: number): string {
  const t = squash(s);
  if (t.length <= max) return t;
  const head = t.slice(0, max - 1);
  return head.slice(0, Math.max(head.lastIndexOf(' '), Math.floor(max / 2))).replace(/[,;:.\s]+$/, '') + '…';
}

/** Primeras n frases del texto, sin pasar de max caracteres. */
export function firstSentences(s: string, n: number, max: number): string {
  const parts = squash(s).split(/(?<=[.!?])\s+/);
  return cut(parts.slice(0, n).join(' '), max);
}

export function longDate(date: string): string {
  const wd = DAY_NAMES[new Date(date + 'T12:00:00Z').getUTCDay()]!;
  const [, m, day] = date.split('-').map(Number) as [number, number, number];
  return `${wd} ${day} ${MONTHS[m - 1]}`;
}

const pending = (t: Task) => t.status === 'pendiente' || t.status === 'en_progreso';

function byPriority<T extends { priority: string; dueDate: string | null; dueTime: string | null; title: string }>(a: T, b: T): number {
  return (
    (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1) ||
    (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
    (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99') ||
    a.title.localeCompare(b.title)
  );
}

function more(list: string[], total: number): string[] {
  return total > list.length ? [...list, `· y ${total - list.length} más`] : list;
}

/** Eventos reales (no demo) cuyo dia local es `date`. */
export function eventsOn(ctx: AppContext, date: string): CalendarEvent[] {
  const tz = ctx.timeZone();
  const rows = ctx.repos.events.list({
    where: ['is_demo = 0', 'start >= ?', 'start < ?'],
    params: [addDays(date, -1), addDays(date, 2)],
    orderBy: 'start',
  });
  return rows.filter((e) => (e.allDay ? e.start.slice(0, 10) === date : toDateStr(new Date(e.start), tz) === date));
}

function openTasks(ctx: AppContext): Task[] {
  return ctx.repos.tasks.list({ where: ['is_demo = 0', TAREAS_SIN_ARCHIVADOS, "status IN ('pendiente','en_progreso')"] });
}

function staleWarning(ctx: AppContext, now: Date): string | null {
  const row = ctx.db.prepare('SELECT MAX(finished_at) AS t FROM sync_runs').get() as { t: string | null };
  if (!row.t) return '⚠️ Gmail y Calendar aún no se han sincronizado.';
  const hours = (now.getTime() - Date.parse(row.t)) / 3_600_000;
  return hours > 26 ? `⚠️ Gmail y Calendar sin sincronizar desde hace ${Math.round(hours)} h: los datos pueden estar viejos.` : null;
}

/** Una reunión es cualquier evento cuyo título contiene "reunión"/"reunion" (con o sin tilde, en cualquier caso). */
export function isMeeting(title: string): boolean {
  return /reuni[oó]n/i.test(title);
}

/** Un evento es importante si su título va todo en MAYÚSCULAS (convención de Dani; cursos y prácticas no lo son) o es una reunión. */
export function isImportantEvent(title: string): boolean {
  if (isMeeting(title)) return true;
  const letters = title.replace(/[^\p{L}]/gu, '');
  return letters.length >= 3 && letters === letters.toUpperCase();
}

interface Candidate {
  line: string;
  at: number | null;
  time: string | null;
}

/** Lo importante mas proximo de hoy: eventos con hora y tareas de prioridad alta de hoy. */
function nextImportant(ctx: AppContext, today: string, now: Date, tasks: Task[]): Candidate | null {
  const tz = ctx.timeZone();
  const cands: Candidate[] = [];
  for (const e of eventsOn(ctx, today)) {
    if (e.allDay || !isImportantEvent(e.title)) continue;
    const at = Date.parse(e.start);
    if (at >= now.getTime()) cands.push({ line: `📅 ${toTimeStr(new Date(at), tz)} · ${e.title}`, at, time: toTimeStr(new Date(at), tz) });
  }
  for (const t of tasks) {
    if (t.priority !== 'alta' || t.dueDate !== today) continue;
    if (t.dueTime) {
      const at = zonedToUtc(today, t.dueTime, tz).getTime();
      if (at >= now.getTime()) cands.push({ line: `🔴 ${t.dueTime} · ${t.title}`, at, time: t.dueTime });
    } else cands.push({ line: `🔴 ${t.title}`, at: null, time: null });
  }
  const timed = cands.filter((c) => c.at !== null).sort((a, b) => a.at! - b.at!);
  return timed[0] ?? cands[0] ?? null;
}

function importantEmails(ctx: AppContext, now: Date): Email[] {
  const since = new Date(now.getTime() - 48 * 3_600_000).toISOString();
  return ctx.repos.emails.list({
    where: ['is_demo = 0', "priority = 'alta'", 'archived = 0', '(read = 0 OR needs_reply = 1)', 'received_at >= ?'],
    params: [since],
    orderBy: 'needs_reply DESC, received_at DESC',
    limit: 5,
  });
}

function topNews(ctx: AppContext, now: Date): NewsItem | undefined {
  const since = new Date(now.getTime() - 72 * 3_600_000).toISOString();
  return ctx.repos.news.list({
    where: ['is_demo = 0', 'COALESCE(published_at, created_at) >= ?'],
    params: [since],
    orderBy: 'relevance DESC, published_at DESC',
    limit: 1,
  })[0];
}

export function buildMorningBrief(ctx: AppContext, now: Date = ctx.now()): string {
  const tz = ctx.timeZone();
  const today = toDateStr(now, tz);
  const tasks = openTasks(ctx);
  const out: string[] = [`☀️ Buenos días, Jefe — ${longDate(today)}`];

  // 1. Lo mas importante y lo que hay antes.
  const next = nextImportant(ctx, today, now, tasks);
  out.push('', '🎯 Lo más importante de hoy', next ? next.line : 'Nada marcado como importante para hoy.');
  if (next?.at) {
    const before = tasks
      .filter((t) => t.dueDate === today && t.dueTime && zonedToUtc(today, t.dueTime, tz).getTime() < next.at!)
      .sort(byPriority);
    out.push(
      before.length
        ? 'Antes: ' + before.map((t) => `${t.dueTime} ${t.title}`).join(' · ')
        : `Antes: nada pendiente, tienes libre hasta las ${next.time}.`,
    );
  }

  // 2. Vencen hoy y atrasadas.
  const due = tasks.filter((t) => t.dueDate === today).sort(byPriority);
  const late = tasks.filter((t) => t.dueDate !== null && t.dueDate < today).sort(byPriority);
  if (due.length)
    out.push('', '📋 Vencen hoy', ...more(due.slice(0, MAX_LIST).map((t) => `• ${t.dueTime ? t.dueTime + ' ' : ''}${t.title}`), due.length));
  if (late.length)
    out.push(
      '',
      '⏰ Atrasadas',
      ...more(late.slice(0, MAX_LIST).map((t) => `• ${t.title} (${diffDays(today, t.dueDate!)} d)`), late.length),
    );

  // 3. Correos muy importantes: una frase cada uno.
  const mails = importantEmails(ctx, now);
  if (mails.length)
    out.push(
      '',
      '📧 Correos importantes',
      ...mails.map((m) => `• ${m.fromName}: ${cut(m.summary ?? `${m.subject}. ${m.snippet}`, 140)}`),
    );

  // 4. Noticia del dia segun las preferencias (relevancia calculada en el dashboard).
  const news = topNews(ctx, now);
  if (news) {
    const body = news.summary ? firstSentences(news.summary, 3, 420) : '';
    out.push('', '📰 Noticia del día', `${news.title} (${news.sourceName})`, ...(body ? [body] : []), ...(news.url ? [news.url] : []));
  }

  const warn = staleWarning(ctx, now);
  if (warn) out.push('', warn);
  return out.join('\n');
}

export function buildEveningBrief(ctx: AppContext, now: Date = ctx.now()): string {
  const tz = ctx.timeZone();
  const today = toDateStr(now, tz);
  const [from, to] = dayRange(today, tz);
  const tasks = ctx.repos.tasks.list({ where: ['is_demo = 0', TAREAS_SIN_ARCHIVADOS] });
  const out: string[] = [`🌙 Cierre del día, Jefe — ${longDate(today)}`];

  const done = tasks
    .filter((t) => t.status === 'completada' && t.completedAt && Date.parse(t.completedAt) >= from && Date.parse(t.completedAt) < to)
    .sort((a, b) => a.completedAt!.localeCompare(b.completedAt!));
  out.push('', done.length ? `✅ Hecho hoy (${done.length})` : '✅ Hecho hoy', ...(done.length ? more(done.slice(0, 8).map((t) => `• ${t.title}`), done.length) : ['Nada marcado como completado hoy.']));

  const open = tasks.filter(pending);
  const dueNow = open.filter((t) => t.dueDate !== null && t.dueDate <= today).sort(byPriority);
  if (dueNow.length)
    out.push(
      '',
      `⏳ Pendiente (${dueNow.length})`,
      ...more(
        dueNow.slice(0, MAX_LIST).map((t) => `• ${t.title}${t.dueDate! < today ? ` (${diffDays(today, t.dueDate!)} d de retraso)` : ''}`),
        dueNow.length,
      ),
    );
  else out.push('', '⏳ Pendiente', 'Nada vencido ni para hoy. 👌');

  const tomorrow = addDays(today, 1);
  const tomorrowItems = [
    ...eventsOn(ctx, tomorrow)
      .filter((e) => !e.allDay)
      .map((e) => ({ key: toTimeStr(new Date(e.start), tz), line: `📅 ${toTimeStr(new Date(e.start), tz)} · ${e.title}` })),
    ...open.filter((t) => t.dueDate === tomorrow).sort(byPriority).map((t) => ({ key: t.dueTime ?? '99:99', line: `• ${t.dueTime ? t.dueTime + ' ' : ''}${t.title}` })),
  ].sort((a, b) => a.key.localeCompare(b.key));
  if (tomorrowItems.length)
    out.push('', '➡️ Mañana', ...more(tomorrowItems.slice(0, 4).map((i) => i.line), tomorrowItems.length));

  const entries = ctx.repos.timeEntries.list({ where: ['is_demo = 0', 'start >= ?', 'start < ?', 'end IS NOT NULL'], params: [new Date(from).toISOString(), new Date(to).toISOString()] });
  const work = entries.filter((e) => e.category === 'trabajo').reduce((s, e) => s + (Date.parse(e.end!) - Date.parse(e.start)), 0);
  if (work > 0) {
    const mins = Math.round(work / 60_000);
    out.push('', `⏱ Trabajo registrado: ${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} min`);
  }
  return out.join('\n');
}
