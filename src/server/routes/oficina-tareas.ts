// Rutas de las tareas de la oficina (modo coordinador). Pasan por el inicio de sesión del dashboard.
// - GET  /oficina/tareas                 lista (filtros ?estado=a,b &planta= &limite=)
// - GET  /oficina/tareas/:id             tarea + agentes + historial
// - POST /oficina/tareas/:id/reanudar    reanuda una interrumpida (solo relanza lo que no terminó)
// - POST /oficina/tareas/:id/cancelar
// - GET  /oficina/agentes/:id            agente con su historial completo y resultado
// - GET  /oficina/documentos/:id         la web generada (index.html) con CSP estricta

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import { Hono } from 'hono';
import type { OfficeTaskStatus } from '@shared/oficina';
import { ApiError } from '../http';
import { ESTADOS_TAREA } from '../oficina/tareas/almacen';
import type { TaskBus } from '../oficina/tareas/bus';

export interface OficinaTareasDeps {
  bus: TaskBus;
  reanudarTarea(id: string): { ok: true; estado: OfficeTaskStatus } | { ok: false; error: string };
  cancelarTarea(id: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Carpeta de trabajo de la planta (donde están sus `informes/`). */
  carpetaPlanta(id: string): string | null;
}

const ID = /^[\w:-]{1,200}$/;

/** CSP de los documentos generados: sin scripts, sin peticiones y sin formularios. */
export const CSP_DOCUMENTO = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox";

function id(raw: string): string {
  if (!ID.test(raw)) throw new ApiError(400, 'Id no válido');
  return raw;
}

/** ¿`hijo` está dentro de `padre`? (rutas ya resueltas) */
function dentro(padre: string, hijo: string): boolean {
  const r = relative(padre, hijo);
  return !!r && !r.startsWith('..') && !isAbsolute(r) && !r.split(sep).includes('..');
}

export function oficinaTareasRoutes(d: OficinaTareasDeps): Hono {
  const app = new Hono();
  const store = d.bus.store;

  app.get('/oficina/tareas', (c) => {
    const estados = (c.req.query('estado') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s): s is OfficeTaskStatus => ESTADOS_TAREA.includes(s as OfficeTaskStatus));
    const planta = c.req.query('planta');
    const limite = Number(c.req.query('limite') ?? 50);
    return c.json({
      tareas: store.tareas({ estados, planta: planta && ID.test(planta) ? planta : undefined, limite: Number.isFinite(limite) ? limite : 50 }),
    });
  });

  app.get('/oficina/tareas/:id', (c) => {
    const tarea = store.tarea(id(c.req.param('id')));
    if (!tarea) throw new ApiError(404, 'Esa tarea no existe');
    return c.json({ tarea, agentes: store.agentesDeTarea(tarea.id), eventos: store.eventos(tarea.id, { limite: 2000 }) });
  });

  app.post('/oficina/tareas/:id/reanudar', (c) => {
    const r = d.reanudarTarea(id(c.req.param('id')));
    if (!r.ok) throw new ApiError(409, r.error);
    return c.json(r, 202);
  });

  app.post('/oficina/tareas/:id/cancelar', async (c) => {
    const r = await d.cancelarTarea(id(c.req.param('id')));
    if (!r.ok) throw new ApiError(409, r.error);
    return c.json(r);
  });

  app.get('/oficina/agentes/:id', (c) => {
    const agente = store.agente(id(c.req.param('id')));
    if (!agente) throw new ApiError(404, 'Ese agente no existe');
    return c.json({ agente, eventos: store.eventos(agente.tareaId, { agenteId: agente.id, limite: 5000 }) });
  });

  app.get('/oficina/documentos/:id', (c) => {
    const tarea = store.tarea(id(c.req.param('id')));
    if (!tarea?.web) throw new ApiError(404, 'Esa tarea no tiene documento');
    const cwd = d.carpetaPlanta(tarea.planta);
    if (!cwd) throw new ApiError(404, 'La planta no tiene carpeta');
    const raiz = join(cwd, 'informes');
    const ruta = join(cwd, tarea.web);
    if (!/[\\/]index\.html$/.test(ruta) || !existsSync(raiz) || !existsSync(ruta)) throw new ApiError(404, 'El documento ya no existe');
    // Se resuelven enlaces: el archivo real tiene que estar dentro de `informes/` de la planta.
    if (!dentro(realpathSync(raiz), realpathSync(ruta))) throw new ApiError(403, 'Ruta no permitida');
    return c.body(readFileSync(ruta, 'utf8'), 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': CSP_DOCUMENTO,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
  });

  return app;
}
