import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { calendarImportSchema, gmailImportSchema, gmailNeedsReply, gmailPriority, importCalendar, importGmail } from '../src/server/integrations/google-import';

let ctx: AppContext;

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }));
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
});

const gmail = (extra: { labels?: string[]; snippet?: string } = {}) =>
  gmailImportSchema.parse({
    kind: 'gmail',
    threads: [
      {
        id: 't1',
        viewUrl: 'https://mail.google.com/mail/#all/t1',
        messages: [
          { threadId: 't1', sender: 'Ana López <ana@example.com>', subject: 'Comida', snippet: extra.snippet ?? 'No te olvides&#39;', date: '2026-10-20T10:00:00Z', labelIds: extra.labels ?? ['UNREAD', 'IMPORTANT', 'CATEGORY_PERSONAL', 'INBOX'] },
        ],
      },
      { id: 't2', messages: [{ threadId: 't2', sender: 'noreply@github.com', subject: 'Aviso', snippet: 'x͏ ͏ ͏', date: '2026-10-19T10:00:00Z', labelIds: ['CATEGORY_UPDATES', 'INBOX'] }] },
    ],
  });

describe('importación de Gmail', () => {
  it('importa sin duplicar y respeta lo marcado en la app', () => {
    const r1 = importGmail(ctx, gmail());
    expect(r1).toMatchObject({ added: 2, updated: 0 });
    const ana = ctx.repos.emails.list({ where: ["external_id = 't1'"] })[0]!;
    expect(ana).toMatchObject({ fromName: 'Ana López', fromAddress: 'ana@example.com', snippet: "No te olvides'", priority: 'alta', needsReply: true, read: false, isDemo: false, source: 'gmail' });
    expect(ana.url).toBe('https://mail.google.com/mail/#all/t1');
    const gh = ctx.repos.emails.list({ where: ["external_id = 't2'"] })[0]!;
    expect(gh.snippet).toBe('x');
    expect(gh.needsReply).toBe(false);

    // El usuario archiva y cambia "necesita respuesta"; luego Gmail marca el correo como leido.
    ctx.repos.emails.update(ana.id, { archived: true, needsReply: false });
    const r2 = importGmail(ctx, gmail({ labels: ['IMPORTANT', 'CATEGORY_PERSONAL', 'INBOX'] }));
    expect(r2).toMatchObject({ added: 0, updated: 2 });
    const after = ctx.repos.emails.get(ana.id)!;
    expect(after).toMatchObject({ archived: true, needsReply: false, read: true });
    expect(ctx.repos.emails.count(false)).toBe(2);
  });

  it('acepta mensajes sin fecha, omite los hilos sin ninguna fecha y lo cuenta', () => {
    const input = gmailImportSchema.parse({
      kind: 'gmail',
      threads: [
        // Hilo valido con un mensaje sin fecha (ni asunto, extracto, etiquetas ni enlace): se ignora ese mensaje.
        {
          id: 'ok1',
          messages: [
            { threadId: 'ok1', sender: 'Ana <ana@example.com>', subject: 'Hola', snippet: 'Primero', date: '2026-10-20T10:00:00Z', labelIds: ['INBOX'] },
            { threadId: 'ok1', sender: 'Luis <luis@example.com>' },
          ],
        },
        { id: 'sin1', messages: [{ threadId: 'sin1', sender: 'x@example.com' }] },
        { id: 'sin2', messages: [{ threadId: 'sin2', sender: 'y@example.com', date: 'no es una fecha' }] },
      ],
    });
    const r = importGmail(ctx, input);
    expect(r).toMatchObject({ added: 1, updated: 0, skipped: 2 });
    expect(r.run.message).toBe('1 nuevos, 0 actualizados, 2 sin fecha (omitidos)');
    const ok = ctx.repos.emails.list({ where: ["external_id = 'ok1'"] })[0]!;
    expect(ok).toMatchObject({ fromName: 'Ana', subject: 'Hola', snippet: 'Primero', receivedAt: '2026-10-20T10:00:00.000Z' });
    expect(ctx.repos.emails.count(false)).toBe(1);
  });

  it('sin hilos omitidos el mensaje no menciona la fecha', () => {
    const r = importGmail(ctx, gmail());
    expect(r.skipped).toBe(0);
    expect(r.run.message).toBe('2 nuevos, 0 actualizados');
  });

  it('prioridad y respuesta a partir de etiquetas', () => {
    expect(gmailPriority(['CATEGORY_PROMOTIONS', 'IMPORTANT'])).toBe('baja');
    expect(gmailPriority(['IMPORTANT', 'CATEGORY_UPDATES'])).toBe('media');
    expect(gmailNeedsReply('noreply.avisos@example.com', ['CATEGORY_PERSONAL'])).toBe(false);
  });
});

const calendar = (events: { id: string; summary: string; start: object; end: object; status?: string }[]) =>
  calendarImportSchema.parse({
    kind: 'calendar',
    from: '2026-10-14T00:00:00+02:00',
    to: '2026-12-21T00:00:00+01:00',
    calendars: [{ id: 'persona@example.com', timeZone: 'Europe/Madrid', events }],
  });

describe('importación de Google Calendar', () => {
  it('importa, actualiza y elimina lo borrado en Google sin tocar los eventos internos', () => {
    ctx.repos.events.insert({ isDemo: false, title: 'Interno', description: null, location: null, start: '2026-10-21T08:00:00Z', end: '2026-10-21T09:00:00Z', allDay: false, source: 'internal', externalId: null });
    const r1 = importCalendar(
      ctx,
      calendar([
        { id: 'e1', summary: 'Reunión', start: { dateTime: '2026-10-20T22:30:00+02:00' }, end: { dateTime: '2026-10-20T23:30:00+02:00' } },
        { id: 'e2', summary: 'Festivo', start: { date: '2026-11-01T00:00:00Z' }, end: { date: '2026-11-02T00:00:00Z' } },
        { id: 'e3', summary: 'Cancelado', start: { dateTime: '2026-10-22T10:00:00+02:00' }, end: { dateTime: '2026-10-22T11:00:00+02:00' }, status: 'cancelled' },
      ]),
    );
    expect(r1).toMatchObject({ added: 2, updated: 0, removed: 0 });
    const festivo = ctx.repos.events.list({ where: ["external_id = 'persona@example.com:e2'"] })[0]!;
    expect(festivo).toMatchObject({ allDay: true, start: '2026-10-31T23:00:00.000Z', end: '2026-11-01T23:00:00.000Z' });

    const r2 = importCalendar(ctx, calendar([{ id: 'e1', summary: 'Reunión con Simón', start: { dateTime: '2026-10-20T22:30:00+02:00' }, end: { dateTime: '2026-10-20T23:30:00+02:00' } }]));
    expect(r2).toMatchObject({ added: 0, updated: 1, removed: 1 });
    const titles = ctx.repos.events.list().map((e) => e.title).sort();
    expect(titles).toEqual(['Interno', 'Reunión con Simón']);
  });

  it('los eventos de Google no se pueden editar ni borrar desde la app', async () => {
    importCalendar(ctx, calendar([{ id: 'e1', summary: 'Reunión', start: { dateTime: '2026-10-20T22:30:00+02:00' }, end: { dateTime: '2026-10-20T23:30:00+02:00' } }]));
    const id = ctx.repos.events.list()[0]!.id;
    const app = createApp(ctx, { ai: null });
    const headers = { host: '127.0.0.1:4310', 'x-personal-os': '1', 'content-type': 'application/json' };
    const patch = await app.request(`/api/events/${id}`, { method: 'PATCH', headers, body: JSON.stringify({ title: 'Otro' }) });
    expect(patch.status).toBe(409);
    const del = await app.request(`/api/events/${id}`, { method: 'DELETE', headers });
    expect(del.status).toBe(409);
  });
});
