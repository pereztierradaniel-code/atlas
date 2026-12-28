// Avisos de una frase por Telegram: tareas importantes (3 d y 1 d antes), eventos importantes
// (1 d y 60 min antes) y fechas fijas (3 d, 1 d y el propio dia). Se ejecuta cada pocos minutos;
// cada aviso se envia una sola vez (clave en kv, que escribe quien envia).

import { addDays, diffDays, toDateStr, toTimeStr } from '@shared/time';
import type { AppContext } from '../context';
import { TAREAS_SIN_ARCHIVADOS } from '../db/tables';
import { eventsOn, isImportantEvent, isMeeting, longDate } from './briefs';
import { MEETING_BRIEF_MINUTES, meetingBrief } from './meetings';
import { esDeNoche } from './silencio';
import { primeraFrase, recortar, sinHtml } from './voz';
import type { CalendarEvent } from '@shared/types';

export interface Alert {
  /** Clave unica del aviso: si ya esta en kv, no se repite. */
  key: string;
  text: string;
}

/** Hora local a partir de la cual salen los avisos "por dia" (el PC suele despertar con Dani). */
export const DAY_ALERT_FROM = '09:45';
const DAY_ALERT_UNTIL = '22:00';

const FIXED_DATE = /suscripci[oó]n|renovaci[oó]n|cumplea[nñ]os|vencimiento|\bplazo\b|\bfecha fija\b/i;
export const isFixedDate = (title: string): boolean => FIXED_DATE.test(title);
const SUBSCRIPTION = /suscripci[oó]n/i;

/** Lugar y notas de un evento, en líneas aparte (vacío si no tiene). */
function detalle(e: CalendarEvent): string {
  const lugar = e.location?.trim() ? `\n📍 ${recortar(e.location, 100)}` : '';
  const notas = recortar(sinHtml(e.description), 160);
  return lugar + (notas ? `\n📝 ${notas}` : '');
}

const when = (days: number) => (days === 0 ? 'hoy' : days === 1 ? 'mañana' : `en ${days} días`);

export function dueAlerts(ctx: AppContext, now: Date = ctx.now()): Alert[] {
  const tz = ctx.timeZone();
  const today = toDateStr(now, tz);
  const clock = toTimeStr(now, tz);
  const dayWindow = clock >= DAY_ALERT_FROM && clock < DAY_ALERT_UNTIL;
  const out: Alert[] = [];

  if (dayWindow) {
    // Tareas importantes: 3 d y 1 d antes.
    const tareas = ctx.repos.tasks
      .list({ where: ['is_demo = 0', TAREAS_SIN_ARCHIVADOS, "priority = 'alta'", "status IN ('pendiente','en_progreso')", 'due_date IS NOT NULL'] })
      .map((t) => ({ t, n: diffDays(t.dueDate!, today) }))
      .filter(({ n }) => n === 3 || n === 1);
    for (const { t, n } of tareas) {
      // Solo con 1 o 2 tareas cabe una frase de resumen (sale de sus notas).
      const resumen = tareas.length <= 2 ? primeraFrase(t.notes) : '';
      out.push({ key: `task:${t.id}:${t.dueDate}:${n}`, text: `🔴 Tarea importante ${when(n)} (${longDate(t.dueDate!)}): ${t.title}${resumen ? `\n${resumen}` : ''}` });
    }
    // Eventos: los de hoy ya van en el resumen; aqui 1 d antes (importantes), 3 d / 1 d / hoy (fijas)
    // y las suscripciones solo 2 d antes.
    const horizon = [0, 1, 2, 3].flatMap((n) => eventsOn(ctx, addDays(today, n)).map((e) => ({ e, n })));
    for (const { e, n } of horizon) {
      const id = e.externalId ?? e.id;
      const day = addDays(today, n);
      const suscripcion = SUBSCRIPTION.test(e.title);
      if (suscripcion ? n !== 2 : n === 2) continue;
      if (isFixedDate(e.title)) out.push({ key: `fixed:${id}:${day}:${n}`, text: `📌 ${e.title} ${when(n)} (${longDate(day)})` });
      else if (n === 1 && !e.allDay && isImportantEvent(e.title))
        out.push({ key: `event:${id}:${day}:1d`, text: `📅 Mañana a las ${toTimeStr(new Date(e.start), tz)}: ${e.title}${detalle(e)}` });
    }
  }

  // Reuniones: resumen completo 90 min antes. Otros eventos importantes: 60 min antes (a cualquier hora, hasta que empiezan).
  for (const e of eventsOn(ctx, today)) {
    if (e.allDay) continue;
    const mins = (Date.parse(e.start) - now.getTime()) / 60_000;
    if (isMeeting(e.title)) {
      if (mins > 0 && mins <= MEETING_BRIEF_MINUTES) out.push({ key: `meeting:${e.externalId ?? e.id}:${today}`, text: meetingBrief(ctx, e, now) });
      continue;
    }
    // De noche solo pasan las reuniones.
    if (!isImportantEvent(e.title) || esDeNoche(now, tz)) continue;
    if (mins > 0 && mins <= 60) out.push({ key: `event:${e.externalId ?? e.id}:${today}:60m`, text: `⏰ En ${Math.round(mins)} min (${toTimeStr(new Date(e.start), tz)}): ${e.title}${detalle(e)}` });
  }
  return out;
}
