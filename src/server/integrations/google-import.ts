// Importacion de Gmail y Google Calendar a partir de los datos que leen los
// conectores de Claude (la app no tiene credenciales de Google).
// Formato de entrada normalizado (ver scripts/import-google.ts) y validado.
// - Sin duplicados: cada elemento se identifica por su id de Google (externalId).
// - Se respetan las decisiones locales (archivado, "necesita respuesta", prioridad)
//   al volver a sincronizar.
// - Los eventos borrados en Google dentro del rango sincronizado se eliminan.

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { CalendarEvent, Email, Priority, SyncRun } from '@shared/types';
import { addDays, zonedToUtc } from '@shared/time';
import type { AppContext } from '../context';
import { transaction } from '../db/db';
import { plainText, safeUrl } from './rss';

const gmailMessage = z.object({
  threadId: z.string().min(1).max(100),
  sender: z.string().max(320),
  subject: z.string().max(1000).optional().default(''),
  snippet: z.string().max(5000).optional().default(''),
  /** El conector a veces la omite (o no es valida): esos mensajes se ignoran al importar. */
  date: z.string().max(100).optional(),
  labelIds: z.array(z.string()).default([]),
  viewUrl: z.string().max(2000).optional(),
});

export const gmailImportSchema = z.object({
  kind: z.literal('gmail'),
  account: z.string().max(320).optional(),
  threads: z.array(z.object({ id: z.string().min(1).max(100), viewUrl: z.string().max(2000).optional(), messages: z.array(gmailMessage).min(1) })).max(500),
});

const calTime = z.object({ dateTime: z.string().optional(), date: z.string().optional(), timeZone: z.string().optional() });

export const calendarImportSchema = z.object({
  kind: z.literal('calendar'),
  /** Rango sincronizado [from, to) en ISO: los eventos de Google que ya no esten en el rango se borran. */
  from: z.string().refine((v) => !Number.isNaN(Date.parse(v))),
  to: z.string().refine((v) => !Number.isNaN(Date.parse(v))),
  calendars: z
    .array(
      z.object({
        id: z.string().min(1).max(320),
        timeZone: z.string().max(60).optional(),
        events: z
          .array(
            z.object({
              id: z.string().min(1).max(300),
              summary: z.string().max(1000).optional(),
              description: z.string().max(20000).optional(),
              location: z.string().max(1000).optional(),
              start: calTime,
              end: calTime,
              status: z.string().optional(),
              htmlLink: z.string().max(2000).optional(),
            }),
          )
          .max(2000),
      }),
    )
    .max(20),
});

export type GmailImport = z.infer<typeof gmailImportSchema>;
export type CalendarImport = z.infer<typeof calendarImportSchema>;

// Caracteres invisibles que Gmail usa de relleno en los extractos (escritos como codigos para que se vean).
const INVISIBLE = new RegExp(`[${[0x34f, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0xad].map((c) => String.fromCodePoint(c)).join('')}]`, 'g');

/** Texto de Gmail sin entidades HTML ni caracteres invisibles de relleno. */
function clean(s: string, max: number): string {
  return plainText(s.replace(INVISIBLE, ''), max);
}

const NO_REPLY = /(no-?reply|noreply|nonresponder|notifications?@|mailer-daemon|newsletter|news@|info@|team\.|invoice|statements)/i;

/** Prioridad orientativa a partir de las etiquetas de Gmail (no inventa contenido). */
export function gmailPriority(labels: string[]): Priority {
  if (labels.includes('CATEGORY_PROMOTIONS') || labels.includes('CATEGORY_SOCIAL')) return 'baja';
  if (labels.includes('IMPORTANT') && labels.includes('CATEGORY_PERSONAL')) return 'alta';
  if (labels.includes('IMPORTANT') || labels.includes('STARRED')) return 'media';
  return 'baja';
}

/** Necesita respuesta: correo personal de una persona (no un remitente automatico). */
export function gmailNeedsReply(sender: string, labels: string[]): boolean {
  return labels.includes('CATEGORY_PERSONAL') && !NO_REPLY.test(sender);
}

function senderName(sender: string): { name: string; address: string } {
  const m = /^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/.exec(sender);
  if (m && m[1]!.trim()) return { name: m[1]!.trim(), address: m[2]!.trim() };
  const address = (m?.[2] ?? sender).trim();
  return { name: address, address };
}

function recordRun(ctx: AppContext, integrationId: string, startedAt: string, itemsAdded: number, message: string | null): SyncRun {
  const run: SyncRun = { id: randomUUID(), integrationId, startedAt, finishedAt: new Date().toISOString(), status: 'ok', itemsAdded, message };
  ctx.db
    .prepare('INSERT INTO sync_runs (id, integration_id, started_at, finished_at, status, items_added, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(run.id, run.integrationId, run.startedAt, run.finishedAt, run.status, run.itemsAdded, run.message);
  return run;
}

type DatedMessage = GmailImport['threads'][number]['messages'][number] & { date: string };

const hasValidDate = (m: GmailImport['threads'][number]['messages'][number]): m is DatedMessage =>
  m.date !== undefined && !Number.isNaN(Date.parse(m.date));

export function importGmail(ctx: AppContext, input: GmailImport): { added: number; updated: number; skipped: number; run: SyncRun } {
  const startedAt = new Date().toISOString();
  let added = 0;
  let updated = 0;
  let skipped = 0;
  transaction(ctx.db, () => {
    for (const t of input.threads) {
      // Los mensajes sin fecha valida se ignoran; un hilo sin ninguno con fecha se omite entero.
      const msgs = t.messages.filter(hasValidDate).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
      if (!msgs.length) {
        skipped++;
        continue;
      }
      const last = msgs[msgs.length - 1]!;
      const labels = [...new Set(msgs.flatMap((m) => m.labelIds))];
      const { name, address } = senderName(last.sender);
      const remote = {
        fromName: name.slice(0, 200),
        fromAddress: address.slice(0, 320),
        subject: clean(last.subject || msgs.find((m) => m.subject)?.subject || '(sin asunto)', 300),
        snippet: clean(last.snippet ?? '', 600),
        receivedAt: new Date(last.date).toISOString(),
        read: !msgs.some((m) => m.labelIds.includes('UNREAD')),
        starred: labels.includes('STARRED'),
        url: safeUrl(t.viewUrl ?? last.viewUrl),
      };
      const existing = ctx.db.prepare("SELECT id FROM emails WHERE source = 'gmail' AND external_id = ?").get(t.id) as { id: string } | undefined;
      if (existing) {
        ctx.repos.emails.update(existing.id, remote as Partial<Email>);
        updated++;
      } else {
        ctx.repos.emails.insert({
          ...remote,
          isDemo: false,
          summary: null,
          priority: gmailPriority(labels),
          needsReply: gmailNeedsReply(last.sender, labels),
          archived: false,
          source: 'gmail',
          externalId: t.id,
        });
        added++;
      }
    }
  });
  const omitted = skipped ? `, ${skipped} sin fecha (omitidos)` : '';
  const run = recordRun(ctx, 'gmail', startedAt, added, `${added} nuevos, ${updated} actualizados${omitted}${input.account ? ` · ${input.account}` : ''}`);
  return { added, updated, skipped, run };
}

function eventTimes(start: z.infer<typeof calTime>, end: z.infer<typeof calTime>, tz: string): { start: string; end: string; allDay: boolean } | null {
  if (start.dateTime && end.dateTime) {
    return { start: new Date(start.dateTime).toISOString(), end: new Date(end.dateTime).toISOString(), allDay: false };
  }
  // Google puede devolver la fecha de los eventos de dia completo como "2026-11-01" o "2026-11-01T00:00:00Z".
  const day = (d: string | undefined) => d?.slice(0, 10);
  start = { ...start, date: day(start.date) };
  end = { ...end, date: day(end.date) };
  if (start.date && end.date) {
    // Eventos de dia completo: la fecha de fin de Google es exclusiva.
    return { start: zonedToUtc(start.date, '00:00', tz).toISOString(), end: zonedToUtc(end.date, '00:00', tz).toISOString(), allDay: true };
  }
  if (start.date) {
    return { start: zonedToUtc(start.date, '00:00', tz).toISOString(), end: zonedToUtc(addDays(start.date, 1), '00:00', tz).toISOString(), allDay: true };
  }
  return null;
}

export function importCalendar(ctx: AppContext, input: CalendarImport): { added: number; updated: number; removed: number; run: SyncRun } {
  const startedAt = new Date().toISOString();
  const tzDefault = ctx.timeZone();
  const from = new Date(input.from).toISOString();
  const to = new Date(input.to).toISOString();
  let added = 0;
  let updated = 0;
  let removed = 0;
  transaction(ctx.db, () => {
    const seen = new Set<string>();
    for (const cal of input.calendars) {
      const tz = cal.timeZone ?? tzDefault;
      for (const ev of cal.events) {
        if (ev.status === 'cancelled') continue;
        const times = eventTimes(ev.start, ev.end, tz);
        if (!times) continue;
        const externalId = `${cal.id}:${ev.id}`;
        seen.add(externalId);
        const data = {
          title: clean(ev.summary || '(sin título)', 140),
          description: ev.description ? clean(ev.description, 2000) : null,
          location: ev.location ? clean(ev.location, 200) : null,
          ...times,
          url: safeUrl(ev.htmlLink),
        };
        const existing = ctx.db.prepare("SELECT id FROM events WHERE source = 'google-calendar' AND external_id = ?").get(externalId) as
          | { id: string }
          | undefined;
        if (existing) {
          ctx.repos.events.update(existing.id, data as Partial<CalendarEvent>);
          updated++;
        } else {
          ctx.repos.events.insert({ ...data, isDemo: false, source: 'google-calendar', externalId });
          added++;
        }
      }
    }
    // Eventos de Google que estaban en el rango sincronizado y ya no existen (borrados o cancelados).
    const calendarIds = input.calendars.map((c) => c.id);
    const stale = ctx.db
      .prepare(`SELECT id, external_id FROM events WHERE source = 'google-calendar' AND start < ? AND "end" > ?`)
      .all(to, from) as { id: string; external_id: string }[];
    for (const row of stale) {
      const calId = row.external_id.slice(0, row.external_id.lastIndexOf(':'));
      if (calendarIds.includes(calId) && !seen.has(row.external_id)) {
        ctx.repos.events.delete(row.id);
        removed++;
      }
    }
  });
  const run = recordRun(ctx, 'google-calendar', startedAt, added, `${added} nuevos, ${updated} actualizados, ${removed} eliminados`);
  return { added, updated, removed, run };
}
