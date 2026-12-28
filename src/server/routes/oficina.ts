// Rutas de la oficina de subagentes. Todas pasan por el inicio de sesión del dashboard.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import { NIVELES_PERMISO } from '@shared/oficina';
import { ApiError } from '../http';
import { EngineBusyError } from '../engine/engine';
import { ARCHIVO_HTML, CARPETA_WEB } from '../oficina/archivo';
import type { FloorSession, Office } from '../oficina/office';
import { liveStateHandler } from './live-state';
import { CSP_DOCUMENTO } from './oficina-tareas';

const sendSchema = z.object({ text: z.string().trim().min(1).max(4000) });
/** Un encargo al equipo puede ser largo (un briefing entero). */
const encargoSchema = z.object({
  text: z.string().trim().min(1).max(20_000),
  /** Id del negocio de businessOS. */
  negocio: z.string().regex(/^[\w-]{1,64}$/).optional(),
});
const nivelSchema = z.object({ nivel: z.enum(NIVELES_PERMISO) });
const demoSchema = z.object({
  speed: z.number().min(0.5).max(50).optional(),
  grabacion: z.string().regex(/^[\w.-]+\.jsonl$/).max(120).optional(),
});
const permissionSchema = z.object({ id: z.string().min(1).max(64), allow: z.boolean() });

async function body<T>(raw: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await raw.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, 'Datos no válidos');
  return parsed.data;
}

export function oficinaRoutes(office: Office): Hono {
  const app = new Hono();

  const floorOf = (id: string): FloorSession => {
    const f = office.floor(id);
    if (!f) throw new ApiError(404, 'Ese piso no existe o está en obras');
    return f;
  };

  app.get('/oficina', (c) => c.json(office.state()));
  app.get('/oficina/stream', liveStateHandler(office));

  app.post('/oficina/:floor/chat', async (c) => {
    const floor = floorOf(c.req.param('floor'));
    const { text } = await body(c.req.raw, sendSchema);
    if (floor.busy) throw new ApiError(409, new EngineBusyError().message.replace('Atlas', 'El coordinador'));
    floor.send(text).catch(() => undefined); // los errores se ven en el estado del piso
    return c.json({ ok: true }, 202);
  });

  // «Encargar al equipo»: el mensaje se convierte en una tarea del bus (modo coordinador con subagentes).
  app.post('/oficina/:floor/encargar', async (c) => {
    const id = c.req.param('floor');
    floorOf(id);
    const { text, negocio } = await body(c.req.raw, encargoSchema);
    const r = office.encargarDesdeChat(id, text, negocio ?? null);
    if (!r.ok) throw new ApiError(409, r.error);
    return c.json(r, 202);
  });

  // Nivel de permisos del piso; se puede cambiar con una tarea en marcha.
  app.post('/oficina/:floor/nivel', async (c) => {
    const id = c.req.param('floor');
    floorOf(id);
    const { nivel } = await body(c.req.raw, nivelSchema);
    office.setNivel(id, nivel);
    return c.json({ ok: true, nivel });
  });

  app.post('/oficina/:floor/permission', async (c) => {
    const floor = floorOf(c.req.param('floor'));
    const { id, allow } = await body(c.req.raw, permissionSchema);
    if (!floor.answer(id, allow)) throw new ApiError(404, 'Ese permiso ya no está pendiente');
    return c.json({ ok: true });
  });

  app.post('/oficina/:floor/stop', async (c) => {
    await floorOf(c.req.param('floor')).stop();
    return c.json({ ok: true });
  });

  // Archivador: informes anteriores (fecha, ámbito, idea ganadora, página y nota). Sin rutas del disco.
  app.get('/oficina/:floor/informes', (c) => {
    floorOf(c.req.param('floor'));
    return c.json({ informes: office.reports(c.req.param('floor')) ?? [] });
  });

  // Web local de un informe (`informes/<carpeta>/index.html`) con la CSP estricta de los documentos.
  // Informe suelto `informes/AAAA-MM-DD Nombre.html` (los que se hacen en el chat del piso).
  app.get('/oficina/:floor/informes/archivo/:nombre', (c) => {
    floorOf(c.req.param('floor'));
    const nombre = c.req.param('nombre');
    if (!ARCHIVO_HTML.test(nombre) || nombre.includes('..')) throw new ApiError(400, 'Nombre no válido');
    const cwd = office.carpetaPlanta(c.req.param('floor'));
    if (!cwd) throw new ApiError(404, 'La planta no tiene carpeta');
    const raiz = join(cwd, 'informes');
    const ruta = join(raiz, nombre);
    if (!existsSync(raiz) || !existsSync(ruta)) throw new ApiError(404, 'El documento ya no existe');
    const r = relative(realpathSync(raiz), realpathSync(ruta));
    if (!r || r.startsWith('..') || isAbsolute(r)) throw new ApiError(403, 'Ruta no permitida');
    return c.body(readFileSync(ruta, 'utf8'), 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': CSP_DOCUMENTO,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
  });

  app.get('/oficina/:floor/informes/html/:dir', (c) => {
    floorOf(c.req.param('floor'));
    const dir = c.req.param('dir');
    if (!CARPETA_WEB.test(dir) || dir.includes('..')) throw new ApiError(400, 'Nombre no válido');
    const cwd = office.carpetaPlanta(c.req.param('floor'));
    if (!cwd) throw new ApiError(404, 'La planta no tiene carpeta');
    const raiz = join(cwd, 'informes');
    const ruta = join(raiz, dir, 'index.html');
    if (!existsSync(raiz) || !existsSync(ruta)) throw new ApiError(404, 'El documento ya no existe');
    // Se resuelven enlaces: el archivo real tiene que estar dentro de `informes/` de la planta.
    const r = relative(realpathSync(raiz), realpathSync(ruta));
    if (!r || r.startsWith('..') || isAbsolute(r)) throw new ApiError(403, 'Ruta no permitida');
    return c.body(readFileSync(ruta, 'utf8'), 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': CSP_DOCUMENTO,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
  });

  // Modo demostración: mueve a las personitas con una grabación, sin chat ni tokens.
  app.get('/oficina/:floor/grabaciones', (c) => {
    floorOf(c.req.param('floor'));
    return c.json({ grabaciones: office.recordings(c.req.param('floor')) });
  });

  app.post('/oficina/:floor/demo', async (c) => {
    const id = c.req.param('floor');
    const floor = floorOf(id);
    const opts = await body(c.req.raw, demoSchema);
    if (floor.busy) throw new ApiError(409, 'El piso está trabajando: la demostración no puede empezar');
    if (!office.startDemo(id, opts)) throw new ApiError(404, 'Esa grabación no existe');
    return c.json({ ok: true }, 202);
  });

  app.post('/oficina/:floor/demo/stop', (c) => {
    const id = c.req.param('floor');
    floorOf(id);
    office.stopDemo(id);
    return c.json({ ok: true });
  });

  app.post('/oficina/:floor/reset', (c) => {
    floorOf(c.req.param('floor')).reset();
    return c.json({ ok: true });
  });

  return app;
}
