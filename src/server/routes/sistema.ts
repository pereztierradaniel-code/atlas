// GET /sistema: rendimiento del portátil (panel «02 Portátil» de Atlas). Pasa por el inicio de sesión.

import { Hono } from 'hono';
import { LectorSistema } from '../sistema';

export function sistemaRoutes(lector: Pick<LectorSistema, 'leer'> = new LectorSistema()): Hono {
  const app = new Hono();
  app.get('/sistema', async (c) => c.json(await lector.leer(), 200, { 'Cache-Control': 'no-store' }));
  return app;
}
