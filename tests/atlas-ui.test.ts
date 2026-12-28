import { beforeEach, describe, expect, it } from 'vitest';
import type { AtlasSnapshot } from '../src/shared/atlas';
import { createApp } from '../src/server/app';
import { buildAtlasSnapshot } from '../src/server/atlas';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { DEFAULT_PRIVACY, maskMoney, maskText, normalizePrivacy } from '../src/client/pages/atlas/privacy';
import { applyToggle } from '../src/client/pages/atlas/useAtlasData';
import { levelFromFloat } from '../src/client/pages/atlas/voiceAudio';
import { coreStatus } from '../src/client/pages/atlas/Atlas';
import { DEFAULT_VOICE, isMicShortcut, normalizeVoice } from '../src/client/pages/atlas/voiceSettings';

describe('modo oculto', () => {
  it('tapa cada cifra pero conserva el formato', () => {
    expect(maskMoney('1.248,30 €')).toBe('*.***,** €');
    expect(maskMoney('+86,20 € esta semana')).toBe('+**,** € esta semana');
  });
  it('un texto tapado no revela su longitud', () => {
    expect(maskText()).toBe('•••••');
  });
  it('normaliza ajustes inválidos con los valores por defecto (todo tapado, apagado)', () => {
    expect(normalizePrivacy(null)).toEqual(DEFAULT_PRIVACY);
    expect(DEFAULT_PRIVACY.on).toBe(false);
    expect(normalizePrivacy({ on: true, chat: false, money: 'x' })).toEqual({ ...DEFAULT_PRIVACY, on: true, chat: false });
  });
});

describe('onda de audio real', () => {
  it('silencio da 0 y una voz fuerte sube', () => {
    expect(levelFromFloat(new Float32Array(256))).toBe(0);
    expect(levelFromFloat(new Float32Array(0))).toBe(0);
    const loud = Float32Array.from({ length: 256 }, (_, i) => (i % 2 ? 0.78 : -0.78));
    expect(levelFromFloat(loud)).toBeGreaterThan(0.9);
    const quiet = Float32Array.from({ length: 256 }, (_, i) => (i % 2 ? 0.015 : -0.015));
    expect(levelFromFloat(quiet)).toBeLessThan(0.1);
  });

  it('el núcleo muestra la voz antes que el motor', () => {
    expect(coreStatus('listening', 'thinking')).toBe('listening');
    expect(coreStatus('transcribing', 'idle')).toBe('thinking');
    expect(coreStatus('speaking', 'idle')).toBe('speaking');
    expect(coreStatus('idle', 'thinking')).toBe('thinking');
  });
});

describe('ajustes de voz', () => {
  it('normaliza lo guardado y reconoce el atajo', () => {
    expect(normalizeVoice(null)).toEqual(DEFAULT_VOICE);
    expect(normalizeVoice({ wake: true, muted: 'si' })).toEqual({ wake: true, muted: false });
    const k = { ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, code: 'Space' };
    expect(isMicShortcut(k)).toBe(true);
    expect(isMicShortcut({ ...k, shiftKey: true })).toBe(false);
    expect(isMicShortcut({ ...k, code: 'KeyA' })).toBe(false);
  });
});

const NOW = new Date('2026-11-12T08:45:00Z');
let ctx: AppContext;
beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => NOW });
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
});

const snap = (tasks: AtlasSnapshot['tasks']): AtlasSnapshot => ({ today: '2026-11-12', userName: 'D', tasks, events: [], projects: [], stats: { done: 0, total: tasks.length, next: null }, agents: [], avisos: [], fallos: [] });
const t = (id: string, over: Partial<AtlasSnapshot['tasks'][number]> = {}) => ({ id, title: id, date: null, time: null, priority: 'media' as const, done: false, late: false, ...over });

describe('marcar tareas', () => {
  it('applyToggle cambia la tarea y recalcula el contador sin contar atrasadas', () => {
    const s = applyToggle(snap([t('a'), t('b'), t('vieja', { late: true })]), 'a', true);
    expect(s.tasks.find((x) => x.id === 'a')?.done).toBe(true);
    expect(s.stats.done).toBe(1);
    expect(applyToggle(s, 'a', false).stats.done).toBe(0);
    expect(applyToggle(s, 'vieja', true).stats.done).toBe(1);
  });

  it('el PATCH del dashboard y Atlas comparten datos: marcar en uno se ve en el otro', async () => {
    const task = ctx.repos.tasks.insert({ title: 'Mandar CV', notes: null, dueDate: '2026-11-12', dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null } as never);
    const app = createApp(ctx);
    const headers = { host: 'localhost:4310', 'Content-Type': 'application/json', 'X-Personal-OS': '1' };
    const done = await app.request(`/api/tasks/${task.id}`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'completada' }) });
    expect(done.status).toBe(200);
    expect(buildAtlasSnapshot(ctx, NOW).stats).toMatchObject({ done: 1, total: 1 });
    await app.request(`/api/tasks/${task.id}`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'pendiente' }) });
    expect(buildAtlasSnapshot(ctx, NOW).stats).toMatchObject({ done: 0, total: 1 });
    expect(ctx.repos.tasks.get(task.id)?.completedAt).toBeNull();
  });
});

describe('chat de Atlas con el motor', () => {
  it('el núcleo piensa mientras el motor trabaja o espera un permiso', async () => {
    const { engineCoreStatus } = await import('../src/client/pages/atlas/useAtlasChat');
    expect(engineCoreStatus('thinking')).toBe('thinking');
    expect(engineCoreStatus('waiting')).toBe('thinking');
    expect(engineCoreStatus('idle')).toBe('idle');
    expect(engineCoreStatus('error')).toBe('idle');
    expect(engineCoreStatus(null)).toBe('idle');
  });
});
