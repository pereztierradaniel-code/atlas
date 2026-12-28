// Inicio de sesion de un solo usuario.
// - La contrasena se guarda solo como hash scrypt con sal (kv 'auth').
// - Las sesiones son tokens aleatorios en una cookie HttpOnly; en la base de
//   datos solo se guarda su hash SHA-256.
// - Politica: si hay contrasena configurada, se exige siempre. Si no la hay,
//   solo se permite el acceso desde el propio equipo (Host local), y la
//   contrasena solo se puede crear desde el propio equipo.

import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { AppContext } from './context';
import { ApiError, readJson, validate } from './http';
import { isLocalHost } from './security';

const COOKIE = 'pos_session';
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

interface StoredPassword {
  salt: string;
  hash: string;
  params: { N: number; r: number; p: number };
  updatedAt: string;
}

const passwordSchema = z
  .string()
  .min(10, 'La contraseña debe tener al menos 10 caracteres')
  .max(200, 'Contraseña demasiado larga');

function scrypt(password: string, salt: Buffer, params: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, 64, params, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<StoredPassword> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT);
  return { salt: salt.toString('base64'), hash: key.toString('base64'), params: { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, updatedAt: new Date().toISOString() };
}

export async function verifyPassword(password: string, stored: StoredPassword): Promise<boolean> {
  const key = await scrypt(password, Buffer.from(stored.salt, 'base64'), { ...stored.params, maxmem: SCRYPT.maxmem });
  const expected = Buffer.from(stored.hash, 'base64');
  return key.length === expected.length && timingSafeEqual(key, expected);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export class AuthService {
  private failures = new Map<string, { count: number; until: number }>();

  constructor(private ctx: AppContext) {}

  get configured(): boolean {
    return Boolean(this.ctx.kv.get<StoredPassword>('auth'));
  }

  requiresAuth(local: boolean): boolean {
    return this.configured || !local;
  }

  createSession(userAgent: string | undefined): { token: string; expires: Date } {
    const token = randomBytes(32).toString('base64url');
    const now = this.ctx.now();
    const expires = new Date(now.getTime() + this.ctx.config.sessionDays * 86_400_000);
    this.ctx.db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(now.toISOString());
    this.ctx.db
      .prepare('INSERT INTO auth_sessions (token_hash, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?)')
      .run(sha256(token), now.toISOString(), expires.toISOString(), (userAgent ?? '').slice(0, 200) || null);
    return { token, expires };
  }

  validSession(token: string | undefined): boolean {
    if (!token) return false;
    const row = this.ctx.db.prepare('SELECT expires_at FROM auth_sessions WHERE token_hash = ?').get(sha256(token)) as
      | { expires_at: string }
      | undefined;
    return Boolean(row && row.expires_at > this.ctx.now().toISOString());
  }

  revoke(token: string | undefined): void {
    if (token) this.ctx.db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(sha256(token));
  }

  revokeAll(exceptToken?: string): void {
    if (exceptToken) this.ctx.db.prepare('DELETE FROM auth_sessions WHERE token_hash <> ?').run(sha256(exceptToken));
    else this.ctx.db.prepare('DELETE FROM auth_sessions').run();
  }

  /** Bloqueo temporal tras varios intentos fallidos desde el mismo cliente. */
  checkLock(client: string): void {
    const f = this.failures.get(client);
    if (f && f.until > Date.now()) {
      const minutes = Math.ceil((f.until - Date.now()) / 60_000);
      throw new ApiError(429, `Demasiados intentos fallidos. Prueba de nuevo en ${minutes} min.`);
    }
  }

  registerFailure(client: string): void {
    const f = this.failures.get(client) ?? { count: 0, until: 0 };
    f.count++;
    if (f.count >= MAX_FAILURES) {
      f.until = Date.now() + LOCK_MS;
      f.count = 0;
    }
    this.failures.set(client, f);
  }

  clearFailures(client: string): void {
    this.failures.delete(client);
  }

  async setPassword(password: string): Promise<void> {
    this.ctx.kv.set('auth', await hashPassword(password));
  }

  async checkPassword(password: string): Promise<boolean> {
    const stored = this.ctx.kv.get<StoredPassword>('auth');
    return stored ? verifyPassword(password, stored) : false;
  }
}

/**
 * Peticion hecha desde el propio equipo: Host local y sin pasar por un proxy
 * (Tailscale serve anade X-Forwarded-For y Tailscale-User-Login).
 */
export function isLocalRequest(c: Context): boolean {
  return isLocalHost(c.req.header('host')) && !c.req.header('x-forwarded-for') && !c.req.header('tailscale-user-login');
}

function clientKey(c: Context): string {
  const fwd = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return fwd || incoming?.socket?.remoteAddress || 'local';
}

/** La cookie es Secure cuando la conexion es HTTPS (directa o a traves de Tailscale). */
function isHttps(c: Context): boolean {
  if (c.req.header('x-forwarded-proto') === 'https') return true;
  if (new URL(c.req.url).protocol === 'https:') return true;
  return (c.req.header('host') ?? '').toLowerCase().split(':')[0]!.endsWith('.ts.net');
}

function startSession(c: Context, auth: AuthService): void {
  const { token, expires } = auth.createSession(c.req.header('user-agent'));
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Strict', secure: isHttps(c), path: '/', expires });
}

const OPEN_PATHS = new Set(['/api/health', '/api/auth/status', '/api/auth/login', '/api/auth/setup', '/api/auth/logout']);

export function authGuard(auth: AuthService): MiddlewareHandler {
  return async (c, next) => {
    if (OPEN_PATHS.has(c.req.path)) return next();
    if (!auth.requiresAuth(isLocalRequest(c))) return next();
    if (auth.validSession(getCookie(c, COOKIE))) return next();
    return c.json({ error: auth.configured ? 'Inicia sesión para continuar' : 'Configura una contraseña desde el propio equipo antes de acceder en remoto', code: 'auth_required' }, 401);
  };
}

export function authRoutes(auth: AuthService): Hono {
  const app = new Hono();
  const body = z.object({ password: z.string().max(200) });

  app.get('/status', (c) => {
    const local = isLocalRequest(c);
    return c.json({
      configured: auth.configured,
      requiresAuth: auth.requiresAuth(local),
      authenticated: auth.validSession(getCookie(c, COOKIE)),
      canSetup: !auth.configured && local,
      local,
    });
  });

  app.post('/setup', async (c) => {
    if (auth.configured) throw new ApiError(409, 'Ya hay una contraseña configurada');
    if (!isLocalRequest(c)) throw new ApiError(403, 'La contraseña solo se puede crear desde el propio equipo');
    const { password } = validate(z.object({ password: passwordSchema }), await readJson(c.req));
    await auth.setPassword(password);
    startSession(c, auth);
    return c.json({ ok: true });
  });

  app.post('/login', async (c) => {
    const client = clientKey(c);
    auth.checkLock(client);
    const { password } = validate(body, await readJson(c.req));
    if (!auth.configured || !(await auth.checkPassword(password))) {
      auth.registerFailure(client);
      throw new ApiError(400, 'Contraseña incorrecta');
    }
    auth.clearFailures(client);
    startSession(c, auth);
    return c.json({ ok: true });
  });

  app.post('/logout', (c) => {
    auth.revoke(getCookie(c, COOKIE));
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.post('/password', async (c) => {
    const token = getCookie(c, COOKIE);
    if (!auth.validSession(token)) throw new ApiError(403, 'Inicia sesión para cambiar la contraseña');
    const client = clientKey(c);
    auth.checkLock(client);
    const { current, next } = validate(z.object({ current: z.string().max(200), next: passwordSchema }), await readJson(c.req));
    if (!(await auth.checkPassword(current))) {
      auth.registerFailure(client);
      throw new ApiError(400, 'La contraseña actual no es correcta', { fields: { current: 'Incorrecta' } });
    }
    await auth.setPassword(next);
    // Cierra las demas sesiones (otros dispositivos) al cambiar la contrasena.
    auth.revokeAll(token);
    return c.json({ ok: true });
  });

  app.post('/logout-all', (c) => {
    const token = getCookie(c, COOKIE);
    if (!auth.validSession(token)) throw new ApiError(403, 'Inicia sesión primero');
    auth.revokeAll(token);
    return c.json({ ok: true });
  });

  return app;
}
