import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';

let ctx: AppContext;
let app: Hono;

const LOCAL = '127.0.0.1:4310';
const REMOTE = 'mi-pc.tail1234.ts.net';

async function call(method: string, path: string, opts: { host?: string; body?: unknown; cookie?: string } = {}) {
  const headers: Record<string, string> = { host: opts.host ?? LOCAL, 'x-personal-os': '1' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, setCookie: res.headers.get('set-cookie') };
}

const cookieOf = (setCookie: string | null) => setCookie!.split(';')[0]!;

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', allowedHosts: [REMOTE] }));
  app = createApp(ctx, { ai: null });
});

describe('inicio de sesión', () => {
  it('sin contraseña: acceso local libre y remoto bloqueado', async () => {
    expect((await call('GET', '/api/tasks')).status).toBe(200);
    const remote = await call('GET', '/api/tasks', { host: REMOTE });
    expect(remote.status).toBe(401);
    expect(remote.body.code).toBe('auth_required');
    const status = await call('GET', '/api/auth/status', { host: REMOTE });
    expect(status.body).toMatchObject({ configured: false, requiresAuth: true, canSetup: false });
  });

  it('una petición reenviada por un proxy no cuenta como local', async () => {
    const res = await app.request('/api/tasks', { headers: { host: LOCAL, 'x-forwarded-for': '100.64.0.7' } });
    expect(res.status).toBe(401);
    const setup = await app.request('/api/auth/setup', {
      method: 'POST',
      headers: { host: LOCAL, 'x-personal-os': '1', 'content-type': 'application/json', 'tailscale-user-login': 'dani@example.com' },
      body: JSON.stringify({ password: 'una-clave-larga' }),
    });
    expect(setup.status).toBe(403);
  });

  it('los hosts no permitidos se rechazan siempre', async () => {
    expect((await call('GET', '/api/health', { host: 'otro.ts.net' })).status).toBe(403);
  });

  it('la contraseña solo se crea desde el propio equipo y exige 10 caracteres', async () => {
    expect((await call('POST', '/api/auth/setup', { host: REMOTE, body: { password: 'una-clave-larga' } })).status).toBe(403);
    expect((await call('POST', '/api/auth/setup', { body: { password: 'corta' } })).status).toBe(400);
    const ok = await call('POST', '/api/auth/setup', { body: { password: 'una-clave-larga' } });
    expect(ok.status).toBe(200);
    expect(ok.setCookie).toMatch(/pos_session=.*HttpOnly.*SameSite=Strict/i);
    expect((await call('POST', '/api/auth/setup', { body: { password: 'otra-clave-larga' } })).status).toBe(409);
  });

  it('con contraseña configurada se exige sesión también en local', async () => {
    const setup = await call('POST', '/api/auth/setup', { body: { password: 'una-clave-larga' } });
    const cookie = cookieOf(setup.setCookie);
    expect((await call('GET', '/api/tasks')).status).toBe(401);
    expect((await call('GET', '/api/tasks', { cookie })).status).toBe(200);
    const logout = await call('POST', '/api/auth/logout', { cookie });
    expect(logout.status).toBe(200);
    expect((await call('GET', '/api/tasks', { cookie })).status).toBe(401);
  });

  it('login remoto por HTTPS de Tailscale con cookie Secure', async () => {
    await call('POST', '/api/auth/setup', { body: { password: 'una-clave-larga' } });
    const login = await call('POST', '/api/auth/login', { host: REMOTE, body: { password: 'una-clave-larga' } });
    expect(login.status).toBe(200);
    expect(login.setCookie).toMatch(/Secure/);
    expect((await call('GET', '/api/tasks', { host: REMOTE, cookie: cookieOf(login.setCookie) })).status).toBe(200);
  });

  it('bloquea tras 5 intentos fallidos', async () => {
    await call('POST', '/api/auth/setup', { body: { password: 'una-clave-larga' } });
    for (let i = 0; i < 5; i++) expect((await call('POST', '/api/auth/login', { body: { password: 'mal' } })).status).toBe(400);
    const locked = await call('POST', '/api/auth/login', { body: { password: 'una-clave-larga' } });
    expect(locked.status).toBe(429);
  });

  it('cambiar la contraseña cierra las demás sesiones', async () => {
    const a = cookieOf((await call('POST', '/api/auth/setup', { body: { password: 'una-clave-larga' } })).setCookie);
    const b = cookieOf((await call('POST', '/api/auth/login', { body: { password: 'una-clave-larga' } })).setCookie);
    const wrong = await call('POST', '/api/auth/password', { cookie: a, body: { current: 'no-es', next: 'clave-nueva-123' } });
    expect(wrong.status).toBe(400);
    const changed = await call('POST', '/api/auth/password', { cookie: a, body: { current: 'una-clave-larga', next: 'clave-nueva-123' } });
    expect(changed.status).toBe(200);
    expect((await call('GET', '/api/tasks', { cookie: a })).status).toBe(200);
    expect((await call('GET', '/api/tasks', { cookie: b })).status).toBe(401);
    expect((await call('POST', '/api/auth/login', { body: { password: 'clave-nueva-123' } })).status).toBe(200);
  });

  it('la contraseña no se guarda en claro', async () => {
    await call('POST', '/api/auth/setup', { body: { password: 'una-clave-larga' } });
    const stored = JSON.stringify(ctx.kv.get('auth'));
    expect(stored).not.toContain('una-clave-larga');
    const rows = ctx.db.prepare('SELECT token_hash FROM auth_sessions').all() as { token_hash: string }[];
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
