// Acceso del iPhone (rediseño 2026-12): un código propio, aparte de la sesión con contraseña.
// Se genera y revoca desde la web (con sesión); el servidor guarda solo su huella SHA-256.
// Cada área (movimientos, saldo, comida…) tiene su permiso, que se apaga desde Ajustes.
// Desde el móvil solo se crean registros: nada se borra ni se edita.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { sleepFromSamples } from '@shared/logic/appleSleep';
import { addDays, todayIn } from '@shared/time';
import { weekStart } from '@shared/logic/funnel';
import type { AppContext } from '../context';
import { ApiError, readJson, validate } from '../http';
import { computeDaily } from './daily';
import { listMood } from '../mood';
import { normalizar, permisosSchema, type Permiso, type Permisos } from '../ios/permisos';
import { BLOQUEO_MS, crearLimites, type LimitesIos } from '../ios/limites';
import { enviarSchema, tratarEnvios, ultimosEnvios } from '../ios/envios';
import { resumenIos, saldoIos } from '../ios/resumen';
import { estimarComidaFoto } from '../meal-photo';
import type { AiProvider } from '../ai/provider';

const CLAVE = 'ios.token';
type Guardado = { hash: string; createdAt: string; lastUsed: string | null; permisos?: Partial<Permisos> };
const huella = (t: string) => createHash('sha256').update(t, 'utf8').digest();

/** App de Scriptable que descarga el cargador del iPhone: archivo fijo del repositorio. */
const RUTA_APP = fileURLToPath(new URL('../../../ios/scriptable/personalos.js', import.meta.url));

const fotoSchema = z
  .object({ imagen: z.string().max(2_600_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/, 'Imagen JPEG no válida') })
  .strict();

const sleepSchema = z.object({
  samples: z
    .array(z.object({ start: z.string().max(40), end: z.string().max(40), value: z.string().max(40) }))
    .max(2000),
});

export function iosTokenRoutes(ctx: AppContext): Hono {
  const app = new Hono();
  app.get('/ios/token', (c) => {
    const g = ctx.kv.get<Guardado>(CLAVE);
    return c.json(g ? { configured: true, createdAt: g.createdAt, lastUsed: g.lastUsed, permisos: normalizar(g.permisos) } : { configured: false });
  });
  app.post('/ios/token', (c) => {
    const previo = ctx.kv.get<Guardado>(CLAVE);
    const token = randomBytes(32).toString('base64url');
    // Un código nuevo conserva los permisos elegidos para el anterior.
    ctx.kv.set(CLAVE, { hash: huella(token).toString('hex'), createdAt: new Date().toISOString(), lastUsed: null, permisos: normalizar(previo?.permisos) } satisfies Guardado);
    return c.json({ token }, 201);
  });
  app.put('/ios/token/permisos', async (c) => {
    const g = ctx.kv.get<Guardado>(CLAVE);
    if (!g) throw new ApiError(404, 'No hay código del iPhone');
    const { permisos } = validate(permisosSchema, await readJson(c.req));
    const nuevos = normalizar({ ...normalizar(g.permisos), ...permisos });
    ctx.kv.set(CLAVE, { ...g, permisos: nuevos });
    return c.json({ permisos: nuevos });
  });
  app.delete('/ios/token', (c) => {
    ctx.kv.delete(CLAVE);
    return c.body(null, 204);
  });
  app.get('/ios/envios', (c) => {
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 20));
    return c.json(ultimosEnvios(ctx, limit));
  });
  return app;
}

type Vars = { Variables: { permisos: Permisos } };

function iosGuard(ctx: AppContext, lim: LimitesIos): MiddlewareHandler<Vars> {
  return async (c, next) => {
    const ahora = lim.reloj();
    if (ahora < lim.bloqueadoHasta) return c.json({ error: 'Demasiados intentos; espera unos minutos' }, 429);
    if (!lim.global.intentar()) return c.json({ error: 'Demasiadas peticiones; espera un minuto' }, 429);
    const g = ctx.kv.get<Guardado>(CLAVE);
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(c.req.header('authorization') ?? '');
    const ok = !!g && !!m && timingSafeEqual(huella(m[1]!), Buffer.from(g.hash, 'hex'));
    if (!ok) {
      if (!lim.fallos.intentar()) {
        lim.bloqueadoHasta = ahora + BLOQUEO_MS;
        return c.json({ error: 'Demasiados intentos; espera unos minutos' }, 429);
      }
      return c.json({ error: 'Código del iPhone no válido' }, 401);
    }
    ctx.kv.set(CLAVE, { ...g, lastUsed: new Date().toISOString() });
    c.set('permisos', normalizar(g.permisos));
    await next();
  };
}

const requiere =
  (p: Permiso): MiddlewareHandler<Vars> =>
  async (c, next) => {
    if (!c.get('permisos')[p]) return c.json({ error: 'Este código no tiene permiso para eso' }, 403);
    await next();
  };

function leerApp(): { codigo: string; etag: string; version: string } {
  const codigo = readFileSync(RUTA_APP, 'utf8');
  const sha = createHash('sha256').update(codigo, 'utf8').digest('hex');
  const version = /const VERSION = '([^']{1,20})'/.exec(codigo)?.[1] ?? sha.slice(0, 8);
  return { codigo, etag: `"${sha}"`, version };
}

/** Rutas del iPhone, fuera de /api: sin cookie ni cabecera anti-CSRF, con su propio código. */
export function iosDeviceRoutes(ctx: AppContext, ai: AiProvider | null = null, opts: { limites?: LimitesIos } = {}): Hono<Vars> {
  const app = new Hono<Vars>();
  const lim = opts.limites ?? crearLimites();
  const grande = (c: { json: (b: unknown, s: 413) => Response }) => c.json({ error: 'Cuerpo demasiado grande' }, 413);
  const limiteFoto = bodyLimit({ maxSize: 3 * 1024 * 1024, onError: grande });
  const limiteNormal = bodyLimit({ maxSize: 512 * 1024, onError: grande });
  // La foto admite hasta 3 MB; todo lo demás, 512 KB.
  app.use('*', (c, next) => (c.req.path.endsWith('/foto') ? limiteFoto(c, next) : limiteNormal(c, next)));
  app.use('*', iosGuard(ctx, lim));

  app.post('/sleep', requiere('sueno'), async (c) => {
    const { samples } = validate(sleepSchema, await readJson(c.req));
    const noche = sleepFromSamples(samples, ctx.timeZone());
    if (!noche) return c.json({ error: 'No hay muestras de sueño válidas' }, 422);
    const previo = ctx.repos.sleep.list({ where: ['date = ?'], params: [noche.date] })[0];
    if (previo && previo.origin !== 'device') throw new ApiError(409, 'Ese día ya tiene un registro hecho a mano; no se pisa');
    const datos = { date: noche.date, bedTime: noche.bedTime, wakeTime: noche.wakeTime, quality: null, origin: 'device' as const, note: 'Salud del iPhone' };
    if (previo) ctx.repos.sleep.update(previo.id, datos);
    else ctx.repos.sleep.insert(datos);
    return c.json(noche);
  });

  app.get('/widget', requiere('resumen'), (c) => {
    const tz = ctx.timeZone();
    const today = todayIn(tz);
    const daily = computeDaily(ctx, today, today);
    const tareas = ctx.repos.tasks.list({ where: ['due_date = ?', "status != 'cancelada'"], params: [today] });
    const sueno = ctx.repos.sleep.list({ where: ['date >= ?'], params: [addDays(today, -1)], limit: 1 })[0];
    const animo = listMood(ctx, today, today).at(-1);
    const entrenos = ctx.repos.sessions.list({ where: ['date BETWEEN ? AND ?', "status = 'completada'"], params: [weekStart(today), today] }).length;
    return c.json({
      fecha: today,
      daily: { done: daily.days[0]?.done ?? 0, total: daily.tasks.length },
      tareas: { done: tareas.filter((t) => t.status === 'completada').length, total: tareas.length },
      sueno: sueno ? { minutes: Math.round((Date.parse(sueno.wakeTime) - Date.parse(sueno.bedTime)) / 60_000), bedTime: sueno.bedTime } : null,
      animo: animo ? { mood: animo.mood, energy: animo.energy, slot: animo.slot } : null,
      entrenos,
    });
  });

  app.get('/resumen', requiere('resumen'), (c) => c.json(resumenIos(ctx, c.get('permisos'), leerApp().version)));

  app.get('/app.js', requiere('resumen'), (c) => {
    const { codigo, etag } = leerApp();
    c.header('ETag', etag);
    c.header('Cache-Control', 'no-store');
    if (c.req.header('if-none-match') === etag) return c.body(null, 304);
    c.header('Content-Type', 'text/javascript; charset=utf-8');
    return c.body(codigo);
  });

  app.post('/foto', requiere('comida'), async (c) => {
    const { imagen } = validate(fotoSchema, await readJson(c.req));
    if (!ai) return c.json({ error: 'Análisis no disponible: no hay IA configurada en el PC' }, 503);
    if (!lim.fotoCorta.intentar() || !lim.fotoDia.intentar()) return c.json({ error: 'Demasiadas fotos seguidas; prueba más tarde' }, 429);
    // Solo estima: la foto no se guarda en el PC y no se registra nada hasta que el móvil lo confirma.
    return c.json({ items: await estimarComidaFoto(ctx, ai, imagen) });
  });

  app.get('/saldo', requiere('saldo'), (c) => {
    if (!lim.saldo.intentar()) return c.json({ error: 'Demasiadas consultas del saldo; espera un minuto' }, 429);
    return c.json(saldoIos(ctx));
  });

  app.post('/enviar', async (c) => {
    const { items } = validate(enviarSchema, await readJson(c.req));
    return c.json({ resultados: tratarEnvios(ctx, items, c.get('permisos')) });
  });
  return app;
}
