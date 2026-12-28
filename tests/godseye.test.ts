import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { gevRealTraffic, resetTrafficProbe } from '../src/server/routes/features';

// Especificacion del apartado «God eye»: God's Eye View (http://localhost:4173, modo
// ?embed=1) incrustado en Personal OS, solo en el PC, y arrancado junto con Personal OS.

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

let ctx: AppContext;
let app: Hono;

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  app = createApp(ctx, { ai: null });
});

describe('God eye: fuera del menú (rediseño 2026-12)', () => {
  it('no hay entrada «God eye» en la navegación', () => {
    expect(read('src/client/lib/routes.ts')).not.toMatch(/to:\s*'\/godeye'/);
  });
  it('/godeye redirige a Inicio y la página se conserva', () => {
    expect(read('src/client/lib/routes.ts')).toMatch(/from:\s*'\/godeye',\s*to:\s*'\/'/);
    expect(read('src/client/pages/GodEye.tsx')).toMatch(/export function GodEyePage/);
  });
});

describe('God eye: cabeceras de seguridad', () => {
  it('permite incrustar solo God\'s Eye View local y nada más', async () => {
    const res = await app.request('/api/health', { headers: { host: 'localhost:4310' } });
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toMatch(/frame-src [^;]*http:\/\/localhost:4173/);
    // Vista previa de Terminales: cualquier puerto, pero solo del propio PC; nunca un comodín de host.
    const frameSrc = /frame-src ([^;]*)/.exec(csp)?.[1]?.split(/\s+/) ?? [];
    expect(frameSrc).toEqual(expect.arrayContaining(['http://localhost:*', 'http://127.0.0.1:*', 'http://[::1]:*']));
    for (const fuente of frameSrc.filter((f) => f.includes('*'))) {
      expect(fuente).toMatch(/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\*$/);
    }
    // Personal OS solo lo puede incrustar él mismo (la capa de cristal de Atlas); nadie de fuera.
    expect(csp).toContain("frame-ancestors 'self'");
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });
});

describe('God eye: arranque conjunto', () => {
  it('el lanzador de Personal OS arranca también God\'s Eye View', () => {
    expect(read('scripts/start-hidden.mjs')).toMatch(/gods-eye-view/);
  });
});

describe('God eye: GET /api/godeye/status', () => {
  const GEV = 'http://localhost:4173/?embed=1';
  const TOMTOM = 'http://localhost:4173/api/tomtom/status';
  const TILE = 'http://localhost:4173/api/tomtom/flow/12/1962/1512.pbf';
  const ourCsp = { 'content-security-policy': "default-src 'self'; connect-src 'self' http://localhost:4310" };

  type Handler = (url: string) => Response | Promise<Response>;
  const mockFetch = (handler: Handler) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => handler(String(input instanceof Request ? input.url : input)));
  const status = () => app.request('/api/godeye/status', { headers: { host: 'localhost:4310' } });
  const tileOk = () => new Response('tile', { status: 200 });
  const gevUp: Handler = (url) => {
    if (url === GEV) return new Response('<html></html>', { status: 200, headers: ourCsp });
    if (url === TILE) return tileOk();
    return new Response('', { status: 404 });
  };
  const withTomtom =
    (body: unknown, tile: Handler = tileOk): Handler =>
    (url) => {
      if (url === TOMTOM) return Response.json(body);
      if (url === TILE) return tile(url);
      return gevUp(url);
    };
  const good = { hasKey: true, dailyCount: 5, budget: 100 };
  const calls = (spy: ReturnType<typeof mockFetch>, url: string) => spy.mock.calls.filter((c) => String(c[0]) === url).length;

  beforeEach(() => {
    resetTrafficProbe();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("devuelve running false, realTraffic false y trafficIssue 'parado' cuando God's Eye View está caído (fetch lanza)", async () => {
    mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ running: false, realTraffic: false, trafficIssue: 'parado' });
  });

  it("no consulta tomtom/status ni la tesela cuando God's Eye View no está en marcha", async () => {
    const spy = mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    await status();
    expect(spy.mock.calls.map((c) => String(c[0]))).toEqual([GEV]);
  });

  it("running es false si otro servidor en 4173 no tiene ':4310' en la CSP", async () => {
    mockFetch((url) =>
      url === GEV ? new Response('otro', { status: 200, headers: { 'content-security-policy': "connect-src 'self'" } }) : Response.json(good),
    );
    expect(await (await status()).json()).toEqual({ running: false, realTraffic: false, trafficIssue: 'parado' });
  });

  it('running es false si el servidor en 4173 no envía cabecera CSP', async () => {
    mockFetch((url) => (url === GEV ? new Response('otro', { status: 200 }) : Response.json(good)));
    expect(await (await status()).json()).toEqual({ running: false, realTraffic: false, trafficIssue: 'parado' });
  });

  it('running es false si la respuesta no es ok aunque la CSP contenga :4310', async () => {
    mockFetch((url) => (url === GEV ? new Response('x', { status: 500, headers: ourCsp }) : Response.json(good)));
    expect(await (await status()).json()).toEqual({ running: false, realTraffic: false, trafficIssue: 'parado' });
  });

  it("con nuestro God's Eye View, clave, cupo y tesela ok devuelve realTraffic true y trafficIssue null", async () => {
    mockFetch(withTomtom(good));
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ running: true, realTraffic: true, trafficIssue: null });
  });

  it("sin clave (hasKey false) devuelve trafficIssue 'sin-clave' sin pedir la tesela", async () => {
    const spy = mockFetch(withTomtom({ hasKey: false, dailyCount: 0, budget: 100 }));
    expect(await (await status()).json()).toEqual({ running: true, realTraffic: false, trafficIssue: 'sin-clave' });
    expect(calls(spy, TILE)).toBe(0);
  });

  it("hasKey que no es exactamente true (cadena 'true') cuenta como 'sin-clave'", async () => {
    const spy = mockFetch(withTomtom({ hasKey: 'true', dailyCount: 0, budget: 100 }));
    expect(await (await status()).json()).toEqual({ running: true, realTraffic: false, trafficIssue: 'sin-clave' });
    expect(calls(spy, TILE)).toBe(0);
  });

  it("sin cupo (dailyCount igual a budget) devuelve trafficIssue 'sin-cupo' sin pedir la tesela", async () => {
    const spy = mockFetch(withTomtom({ hasKey: true, dailyCount: 100, budget: 100 }));
    expect(await (await status()).json()).toEqual({ running: true, realTraffic: false, trafficIssue: 'sin-cupo' });
    expect(calls(spy, TILE)).toBe(0);
  });

  it("dailyCount por encima de budget devuelve 'sin-cupo'", async () => {
    mockFetch(withTomtom({ hasKey: true, dailyCount: 150, budget: 100 }));
    expect(await (await status()).json()).toEqual({ running: true, realTraffic: false, trafficIssue: 'sin-cupo' });
  });

  it('con un cupo justo por debajo del límite hay tráfico real', async () => {
    mockFetch(withTomtom({ hasKey: true, dailyCount: 99, budget: 100 }));
    expect(await (await status()).json()).toEqual({ running: true, realTraffic: true, trafficIssue: null });
  });

  it("la tesela responde 502 (clave con TomTom 401): realTraffic false y trafficIssue 'clave-rechazada'", async () => {
    mockFetch(withTomtom(good, () => new Response('bad gateway', { status: 502 })));
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ running: true, realTraffic: false, trafficIssue: 'clave-rechazada' });
  });

  it("la tesela lanza un error: trafficIssue 'clave-rechazada'", async () => {
    mockFetch(
      withTomtom(good, () => {
        throw new TypeError('socket hang up');
      }),
    );
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ running: true, realTraffic: false, trafficIssue: 'clave-rechazada' });
  });

  it('con 1 minuto de diferencia gevRealTraffic pide la tesela una sola vez (caché)', async () => {
    const spy = mockFetch(withTomtom(good));
    const t0 = 1_000_000;
    expect(await gevRealTraffic(t0)).toEqual({ ok: true, issue: null });
    expect(await gevRealTraffic(t0 + 60_000)).toEqual({ ok: true, issue: null });
    expect(calls(spy, TILE)).toBe(1);
  });

  it('con 11 minutos de diferencia gevRealTraffic vuelve a pedir la tesela', async () => {
    const spy = mockFetch(withTomtom(good));
    const t0 = 1_000_000;
    await gevRealTraffic(t0);
    await gevRealTraffic(t0 + 11 * 60_000);
    expect(calls(spy, TILE)).toBe(2);
  });

  it('la caché también recuerda un rechazo de la tesela durante el minuto siguiente', async () => {
    const spy = mockFetch(withTomtom(good, () => new Response('', { status: 502 })));
    const t0 = 1_000_000;
    expect(await gevRealTraffic(t0)).toEqual({ ok: false, issue: 'clave-rechazada' });
    expect(await gevRealTraffic(t0 + 60_000)).toEqual({ ok: false, issue: 'clave-rechazada' });
    expect(calls(spy, TILE)).toBe(1);
  });

  it('resetTrafficProbe borra la caché y fuerza una nueva petición de la tesela', async () => {
    const spy = mockFetch(withTomtom(good));
    await gevRealTraffic(1_000_000);
    resetTrafficProbe();
    await gevRealTraffic(1_000_000 + 1000);
    expect(calls(spy, TILE)).toBe(2);
  });

  it('tomtom/status con HTML en lugar de JSON da running true, realTraffic false y 200, no 500', async () => {
    mockFetch((url) => (url === TOMTOM ? new Response('<html>no json</html>', { status: 200, headers: { 'content-type': 'text/html' } }) : gevUp(url)));
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ running: true, realTraffic: false });
  });

  it('tomtom/status con 404 da realTraffic false, 200 y sin pedir la tesela', async () => {
    const spy = mockFetch((url) => (url === TOMTOM ? new Response('not found', { status: 404 }) : gevUp(url)));
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ running: true, realTraffic: false });
    expect(calls(spy, TILE)).toBe(0);
  });

  it('si la petición a tomtom/status lanza, realTraffic es false y la ruta responde 200', async () => {
    mockFetch((url) => {
      if (url === TOMTOM) throw new TypeError('socket hang up');
      return gevUp(url);
    });
    const res = await status();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ running: true, realTraffic: false });
  });
});
