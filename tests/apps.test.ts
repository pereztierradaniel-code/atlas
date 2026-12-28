import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { appsRoutes } from '../src/server/routes/apps';
import { ApiError } from '../src/server/http';

function montar() {
  const lanzar = vi.fn();
  const app = new Hono();
  app.route('/api', appsRoutes(lanzar));
  app.onError((e, c) => c.json({ error: e.message }, e instanceof ApiError ? (e.status as 403) : 500));
  return { app, lanzar };
}

const pedir = (app: Hono, headers: Record<string, string>) => app.request('/api/apps/negocios/abrir', { method: 'POST', headers });

describe('abrir el dashboard de negocios', () => {
  it('lo lanza si la petición sale del propio PC', async () => {
    const { app, lanzar } = montar();
    const res = await pedir(app, { host: '127.0.0.1:4310' });
    expect(res.status).toBe(202);
    expect(lanzar).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ host: 'pc.tailnet.ts.net' }],
    [{ host: '127.0.0.1:4310', 'x-forwarded-for': '100.64.0.2' }],
    [{ host: '127.0.0.1:4310', 'tailscale-user-login': 'alguien' }],
  ] as Record<string, string>[][])('no hace nada desde fuera (%o)', async (headers) => {
    const { app, lanzar } = montar();
    expect((await pedir(app, headers)).status).toBe(403);
    expect(lanzar).not.toHaveBeenCalled();
  });
});
