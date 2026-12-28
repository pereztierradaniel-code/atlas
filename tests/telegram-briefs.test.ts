import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { buildEveningBrief, buildMorningBrief, firstSentences } from '../src/server/telegram/briefs';
import { resolveTelegram, sendTelegram } from '../src/server/telegram/send';

// 12 nov 2026, 09:45 en Madrid (CET = UTC+1).
const NOW = new Date('2026-11-12T08:45:00Z');
let ctx: AppContext;

const task = (over: Record<string, unknown>) =>
  ctx.repos.tasks.insert({ title: 'T', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null, ...over } as never);

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => NOW });
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
});

describe('resumen de la mañana', () => {
  it('elige lo importante más próximo y lo que hay antes', () => {
    ctx.repos.events.insert({ title: '📘 Curso: AI Fluency', description: null, location: null, start: '2026-11-12T09:00:00Z', end: '2026-11-12T10:00:00Z', allDay: false, source: 'google', externalId: 'e0', url: null });
    ctx.repos.events.insert({ title: 'REUNIÓN MENTOR', description: null, location: null, start: '2026-11-12T10:00:00Z', end: '2026-11-12T11:00:00Z', allDay: false, source: 'google', externalId: 'e1', url: null });
    task({ title: 'Mandar CV', dueDate: '2026-11-12', dueTime: '10:15' });
    task({ title: 'Llamar banco', dueDate: '2026-11-12', dueTime: '10:30' });
    const text = buildMorningBrief(ctx, NOW);
    expect(text).toContain('jueves 12 nov');
    expect(text).toContain('📅 11:00 · REUNIÓN MENTOR');
    expect(text).not.toContain('Curso: AI Fluency');
    expect(text).toMatch(/Antes: 10:15 Mandar CV · 10:30 Llamar banco/);
    expect(text).toContain('📋 Vencen hoy');
  });

  it('lista atrasadas con los días de retraso y omite secciones vacías', () => {
    task({ title: 'Vieja', dueDate: '2026-11-09' });
    const text = buildMorningBrief(ctx, NOW);
    expect(text).toContain('• Vieja (3 d)');
    expect(text).toContain('Nada marcado como importante');
    expect(text).not.toContain('📧');
    expect(text).not.toContain('📰');
  });

  it('solo incluye correos muy importantes y una frase por correo', () => {
    const mail = (subject: string, priority: string) =>
      ctx.repos.emails.insert({ fromName: 'Ana', fromAddress: 'a@x.es', subject, snippet: '', summary: subject + ' resumen. Segunda frase larga que no debe salir sin cortar nunca ' + 'x'.repeat(200), receivedAt: '2026-11-12T06:00:00Z', priority, needsReply: true, starred: false, archived: false, read: false, source: 'gmail', externalId: subject, url: null } as never);
    mail('Importante', 'alta');
    mail('Promo', 'baja');
    const text = buildMorningBrief(ctx, NOW);
    expect(text).toContain('Ana: Importante resumen.');
    expect(text).not.toContain('Promo');
  });

  it('ignora los datos de demostración', () => {
    task({ title: 'Demo', dueDate: '2026-11-12', isDemo: true });
    expect(buildMorningBrief(ctx, NOW)).not.toContain('Demo');
  });

  it('resume la noticia más relevante en pocas frases', () => {
    ctx.repos.news.insert({ sourceName: 'BCE', title: 'Tipos', url: 'https://x.es/n', publishedAt: '2026-11-12T05:00:00Z', summary: 'Uno. Dos. Tres. Cuatro.', relevance: 90, relevanceReasons: [], feed: 'f', content: null, contentStatus: null } as never);
    const text = buildMorningBrief(ctx, NOW);
    expect(text).toContain('Uno. Dos. Tres.');
    expect(text).not.toContain('Cuatro');
  });
});

describe('cierre del día', () => {
  it('cuenta lo hecho hoy, lo pendiente y lo de mañana', () => {
    const eveningNow = new Date('2026-11-12T17:00:00Z');
    task({ title: 'Hecha', status: 'completada', completedAt: '2026-11-12T12:00:00Z', dueDate: '2026-11-12' });
    task({ title: 'Sin terminar', dueDate: '2026-11-12' });
    task({ title: 'Mañana', dueDate: '2026-11-13', dueTime: '09:00' });
    const text = buildEveningBrief(ctx, eveningNow);
    expect(text).toContain('✅ Hecho hoy (1)');
    expect(text).toContain('• Hecha');
    expect(text).toContain('⏳ Pendiente (1)');
    expect(text).toContain('• Sin terminar');
    expect(text).toContain('09:00 Mañana');
  });
});

describe('utilidades', () => {
  it('firstSentences respeta el máximo', () => {
    expect(firstSentences('A b. C d. E f.', 2, 100)).toBe('A b. C d.');
    expect(firstSentences('palabra '.repeat(50), 1, 30).length).toBeLessThanOrEqual(30);
  });

  it('el envío no filtra el token en los errores', async () => {
    const target = { token: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef', chatId: '1' };
    const bad = (async () => { throw new Error(`fallo en https://api.telegram.org/bot${target.token}/x`); }) as unknown as typeof fetch;
    await expect(sendTelegram('hola', target, bad)).rejects.toThrow(/\*\*\*/);
    await expect(sendTelegram('hola', target, bad)).rejects.not.toThrow(target.token);
  });

  it('resolveTelegram usa el entorno', () => {
    process.env.TELEGRAM_BOT_TOKEN = 'x';
    process.env.TELEGRAM_CHAT_ID = '7';
    expect(resolveTelegram()).toEqual({ token: 'x', chatId: '7' });
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
  });
});
