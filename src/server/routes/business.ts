// Rutas de businessOS. Pasan por el inicio de sesión del dashboard.
// - GET  /business/resumen           negocios con sus series de 30 días (Dashboard de negocios y canal de vídeos, solo lectura)
// - GET  /business/oficinas          oficinas, agentes, investigaciones, informes y avisos
// - GET  /business/atencion          solo los avisos de «Requiere tu atención»
// - GET  /business/dashboard        si el Dashboard de negocios (:4320) está encendido
// - POST /business/informes/leido    quita un informe de «Requiere tu atención»

import { Hono } from 'hono';
import { z } from 'zod';
import { DASHBOARD_NEGOCIOS_URL, type BusinessAtencion, type BusinessDashboard } from '@shared/business';
import { toDateStr } from '@shared/time';
import { resumenNegocios } from '../business/negocios';
import { CLAVE_LEIDOS, canalDeLaOficina, estadoOficinas } from '../business/oficinas';
import type { AppContext } from '../context';
import { ApiError } from '../http';
import type { Office } from '../oficina/office';

const leidoSchema = z.object({ piso: z.string().min(1).max(64), id: z.string().min(1).max(200) });
const MAX_LEIDOS = 500;

export function businessRoutes(ctx: AppContext, office: Office): Hono {
  const app = new Hono();
  const hoy = () => toDateStr(ctx.now(), ctx.timeZone());

  app.get('/business/resumen', (c) => c.json(resumenNegocios(ctx.config.businessDataPath, hoy(), canalDeLaOficina(office, hoy(), ctx.timeZone()))));
  app.get('/business/oficinas', (c) => c.json(estadoOficinas(ctx, office, hoy())));
  app.get('/business/atencion', (c) => c.json({ avisos: estadoOficinas(ctx, office, hoy()).avisos } satisfies BusinessAtencion));

  // El navegador no puede consultar otro puerto (connect-src 'self'): lo comprueba el servidor.
  app.get('/business/dashboard', async (c) => {
    const encendido = await fetch(`${DASHBOARD_NEGOCIOS_URL}/`, { signal: AbortSignal.timeout(1500) }).then(
      async (r) => {
        await r.body?.cancel();
        return r.ok;
      },
      () => false,
    );
    return c.json({ encendido, url: DASHBOARD_NEGOCIOS_URL } satisfies BusinessDashboard);
  });

  app.post('/business/informes/leido', async (c) => {
    const parsed = leidoSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, 'Datos no válidos');
    const { piso, id } = parsed.data;
    if (!office.reports(piso)?.some((r) => r.id === id)) throw new ApiError(404, 'Ese informe no existe');
    const clave = `${piso}:${id}`;
    const antes = ctx.kv.get<string[]>(CLAVE_LEIDOS) ?? [];
    ctx.kv.set(CLAVE_LEIDOS, [...antes.filter((x) => x !== clave), clave].slice(-MAX_LEIDOS));
    return c.json({ ok: true });
  });

  return app;
}
