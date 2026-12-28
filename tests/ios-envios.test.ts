import { beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { iosDeviceRoutes } from '../src/server/routes/ios';
import { crearLimites } from '../src/server/ios/limites';
import { tratarEnvios } from '../src/server/ios/envios';
import { TODOS } from '../src/server/ios/permisos';
import { bbvaStatement } from './helpers/xlsx';

const TZ = 'Europe/Madrid';
let ctx: AppContext;
let app: Hono;
let token: string;
let cuenta: string;
const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
const bearer = (t: string) => ({ 'content-type': 'application/json', host: '127.0.0.1:4310', authorization: `Bearer ${t}` });
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = H, a: Hono = app) {
  const res = await a.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed as any, text, headers: res.headers };
}
const ahoraIso = () => new Date().toISOString();
const mov = (datos: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id: randomUUID(), tipo: 'movimiento', creadoEn: ahoraIso(), datos, ...extra });
const gasto = { tipo: 'gasto', importe: 12.5, concepto: 'Café' };
const enviar = (items: unknown[], t = token) => call('POST', '/ios/enviar', { items }, bearer(t));

beforeEach(async () => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: TZ });
  app = createApp(ctx, { ai: null });
  token = (await call('POST', '/api/ios/token')).body.token;
  cuenta = ctx.repos.accounts.insert({ isDemo: false, name: 'BBVA', institution: null, type: 'corriente', currency: 'EUR', balance: 100, balanceDate: '2026-01-01T00:00:00.000Z', balanceOrigin: 'manual', includeInTotal: true, mirrorOfAccountId: null }).id;
});

describe('permisos del código del iPhone', () => {
  it('un código guardado sin permisos (formato antiguo) los tiene todos', async () => {
    const g = ctx.kv.get<Record<string, unknown>>('ios.token')!;
    delete g.permisos;
    ctx.kv.set('ios.token', g);
    expect((await call('GET', '/ios/resumen', undefined, bearer(token))).status).toBe(200);
    expect((await enviar([mov({ cuenta, ...gasto })])).body.resultados[0].estado).toBe('ok');
  });

  it('quitar un permiso cierra solo esa área', async () => {
    const r = await call('PUT', '/api/ios/token/permisos', { permisos: { movimientos: false } });
    expect(r.status).toBe(200);
    expect(r.body.permisos).toMatchObject({ movimientos: false, resumen: true });
    const e = await enviar([mov({ cuenta, ...gasto })]);
    expect(e.body.resultados[0]).toMatchObject({ estado: 'rechazado' });
    const res = await call('GET', '/ios/resumen', undefined, bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.cuentas).toBeUndefined();
    await call('PUT', '/api/ios/token/permisos', { permisos: { resumen: false } });
    expect((await call('GET', '/ios/resumen', undefined, bearer(token))).status).toBe(403);
    expect((await call('GET', '/ios/app.js', undefined, bearer(token))).status).toBe(403);
  });

  it('cambiar permisos exige la sesión y rechaza claves de más', async () => {
    expect((await call('PUT', '/api/ios/token/permisos', { permisos: { saldo: false } }, { 'content-type': 'application/json', host: '127.0.0.1:4310' })).status).toBe(403);
    expect((await call('PUT', '/api/ios/token/permisos', { permisos: { borrar: true } })).status).toBe(400);
  });

  it('un código nuevo conserva los permisos y el viejo deja de valer; revocar cierra todo', async () => {
    await call('PUT', '/api/ios/token/permisos', { permisos: { saldo: false } });
    const nuevo = (await call('POST', '/api/ios/token')).body.token;
    expect((await call('GET', '/api/ios/token')).body.permisos.saldo).toBe(false);
    expect((await call('GET', '/ios/resumen', undefined, bearer(token))).status).toBe(401);
    expect((await call('GET', '/ios/resumen', undefined, bearer(nuevo))).status).toBe(200);
    await call('DELETE', '/api/ios/token');
    for (const [m, p] of [['GET', '/ios/resumen'], ['GET', '/ios/app.js'], ['POST', '/ios/enviar'], ['GET', '/ios/widget']])
      expect((await call(m!, p!, m === 'POST' ? { items: [] } : undefined, bearer(nuevo))).status).toBe(401);
  });
});

describe('envíos idempotentes: movimientos', () => {
  it('el mismo id dos veces crea un solo movimiento y ajusta el saldo una vez', async () => {
    const item = mov({ cuenta, ...gasto, categoria: 'Ocio' });
    const a = await enviar([item]);
    expect(a.status).toBe(200);
    expect(a.body.resultados[0]).toMatchObject({ id: item.id, estado: 'ok' });
    const b = await enviar([item]);
    expect(b.body.resultados[0]).toMatchObject({ id: item.id, estado: 'duplicado' });
    const txs = ctx.repos.transactions.list();
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: -12.5, type: 'gasto', category: 'Ocio', origin: 'manual', description: 'Café (iPhone)', externalId: `ios:${item.id}` });
    expect(ctx.repos.accounts.get(cuenta)!.balance).toBe(87.5);
  });

  it('un ingreso suma; si el saldo guardado es posterior al movimiento, no lo toca', async () => {
    await enviar([mov({ cuenta, tipo: 'ingreso', importe: 50, concepto: 'Bizum' })]);
    expect(ctx.repos.accounts.get(cuenta)!.balance).toBe(150);
    ctx.repos.accounts.update(cuenta, { balanceDate: new Date(Date.now() + 60_000).toISOString() });
    await enviar([mov({ cuenta, ...gasto })]);
    expect(ctx.repos.accounts.get(cuenta)!.balance).toBe(150);
    expect(ctx.repos.transactions.list()).toHaveLength(2);
  });

  it('un lote con uno válido y otro inválido guarda el válido y rechaza el otro', async () => {
    const r = await enviar([mov({ cuenta, ...gasto }), mov({ cuenta, ...gasto, importe: 0 })]);
    expect(r.status).toBe(200);
    expect(r.body.resultados.map((x: { estado: string }) => x.estado)).toEqual(['ok', 'rechazado']);
    expect(ctx.repos.transactions.list()).toHaveLength(1);
  });

  it('rechaza importes fuera de rango, cuentas que no valen y campos de más', async () => {
    const demo = ctx.repos.accounts.insert({ isDemo: true, name: 'Demo', institution: null, type: 'corriente', currency: 'EUR', balance: 0, balanceDate: '2026-01-01T00:00:00.000Z', balanceOrigin: 'demo', includeInTotal: true, mirrorOfAccountId: null });
    const malos = [
      mov({ cuenta, ...gasto, importe: -5 }),
      mov({ cuenta, ...gasto, importe: 3000.01 }),
      mov({ cuenta: 'no-existe', ...gasto }),
      mov({ cuenta: demo.id, ...gasto }),
      mov({ cuenta, ...gasto, borrar: true }),
      mov({ cuenta, ...gasto, concepto: '' }),
      { ...mov({ cuenta, ...gasto }), tipo: 'borrar' },
    ];
    const r = await enviar(malos);
    expect(r.body.resultados.every((x: { estado: string }) => x.estado === 'rechazado')).toBe(true);
    expect(ctx.repos.transactions.list()).toHaveLength(0);
    expect((await enviar([mov({ cuenta, ...gasto, importe: 3000 })])).body.resultados[0].estado).toBe('ok');
  });

  it('el sobre se valida: más de 50, ids que no son UUID o campos de más dan 400', async () => {
    expect((await enviar(Array.from({ length: 51 }, () => mov({ cuenta, ...gasto })))).status).toBe(400);
    expect((await enviar([{ ...mov({ cuenta, ...gasto }), id: 'abc' }])).status).toBe(400);
    expect((await enviar([{ ...mov({ cuenta, ...gasto }), extra: 1 }])).status).toBe(400);
    expect((await enviar([])).status).toBe(400);
  });

  it('la fecha sale de creadoEn en Europe/Madrid; ni del futuro ni de hace más de 14 días', () => {
    const ahora = new Date('2026-12-07T12:00:00Z');
    const r = tratarEnvios(
      ctx,
      [
        { id: randomUUID(), tipo: 'movimiento', creadoEn: '2026-12-05T23:30:00Z', datos: { cuenta, ...gasto } },
        { id: randomUUID(), tipo: 'movimiento', creadoEn: '2026-12-07T12:10:00Z', datos: { cuenta, ...gasto } },
        { id: randomUUID(), tipo: 'movimiento', creadoEn: '2026-11-22T11:00:00Z', datos: { cuenta, ...gasto } },
        { id: randomUUID(), tipo: 'movimiento', creadoEn: 'ayer', datos: { cuenta, ...gasto } },
      ],
      TODOS,
      ahora,
    );
    expect(r.map((x) => x.estado)).toEqual(['ok', 'rechazado', 'rechazado', 'rechazado']);
    expect(ctx.repos.transactions.list()[0]!.date).toBe('2026-12-06');
  });

  it('la web ve los últimos envíos; el registro se limpia a los 90 días', async () => {
    await enviar([mov({ cuenta, ...gasto }), mov({ cuenta, ...gasto, importe: 0 })]);
    const l = await call('GET', '/api/ios/envios?limit=5');
    expect(l.body).toHaveLength(2);
    expect(l.body.map((x: { estado: string }) => x.estado).sort()).toEqual(['ok', 'rechazado']);
    tratarEnvios(ctx, [mov({ cuenta, ...gasto })] as never, TODOS, new Date(Date.now() + 91 * 86_400_000 + 3_600_000));
    expect(ctx.db.prepare('SELECT count(*) n FROM ios_envios').get()).toMatchObject({ n: 1 });
  });
});

describe('resumen y app del iPhone', () => {
  it('el resumen no lleva saldos', async () => {
    const r = await call('GET', '/ios/resumen', undefined, bearer(token));
    expect(r.status).toBe(200);
    expect(r.body.cuentas).toEqual([{ id: cuenta, nombre: 'BBVA', tipo: 'corriente' }]);
    expect(r.text).not.toMatch(/balance/i);
    expect(r.body.saldo).toBeUndefined();
    expect(r.text).not.toMatch(/"(saldo|balance|total)"\s*:\s*[0-9]/);
  });

  it('app.js se sirve con ETag y responde 304 si no ha cambiado', async () => {
    const a = await call('GET', '/ios/app.js', undefined, bearer(token));
    expect(a.status).toBe(200);
    expect(a.headers.get('cache-control')).toBe('no-store');
    expect(a.text).toContain('const VERSION');
    const etag = a.headers.get('etag')!;
    const b = await call('GET', '/ios/app.js', undefined, { ...bearer(token), 'if-none-match': etag });
    expect(b.status).toBe(304);
    expect(a.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('límites de peticiones', () => {
  let t = 0;
  let solo: Hono;
  beforeEach(() => {
    t = 1_000_000;
    solo = new Hono().route('/ios', iosDeviceRoutes(ctx, null, { limites: crearLimites(() => t) }));
  });

  it('tras 10 códigos malos, 429 durante 15 minutos (incluso con el bueno) y sin repetir el código', async () => {
    const malo = 'z'.repeat(43);
    for (let i = 0; i < 10; i++) expect((await call('GET', '/ios/resumen', undefined, bearer(malo), solo)).status).toBe(401);
    const r = await call('GET', '/ios/resumen', undefined, bearer(malo), solo);
    expect(r.status).toBe(429);
    expect(r.text).not.toContain(malo);
    expect((await call('GET', '/ios/resumen', undefined, bearer(token), solo)).status).toBe(429);
    t += 16 * 60_000;
    expect((await call('GET', '/ios/resumen', undefined, bearer(token), solo)).status).toBe(200);
  });

  it('más de 120 peticiones por minuto, 429', async () => {
    for (let i = 0; i < 120; i++) expect((await call('GET', '/ios/resumen', undefined, bearer(token), solo)).status).toBe(200);
    expect((await call('GET', '/ios/resumen', undefined, bearer(token), solo)).status).toBe(429);
    t += 61_000;
    expect((await call('GET', '/ios/resumen', undefined, bearer(token), solo)).status).toBe(200);
  });
});

describe('extracto e iPhone: sin duplicados', () => {
  const file = (b: Buffer) => b.toString('base64');
  const hoy = new Date();
  const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;

  it('el movimiento del extracto que ya se apuntó en el iPhone no se añade y el saldo lo fija el banco', async () => {
    await enviar([mov({ cuenta, ...gasto })]);
    const extracto = bbvaStatement([
      { fecha: dmy(hoy), concepto: 'Cafeteria Sol', movimiento: 'Pago con tarjeta', importe: -12.5, disponible: 87.5 },
      { fecha: dmy(hoy), concepto: 'Mercadona', movimiento: 'Pago con tarjeta', importe: -20, disponible: 100 },
    ]);
    const prev = await call('POST', '/api/finance/import-bbva?dryRun=true', { accountId: cuenta, file: file(extracto) });
    expect(prev.body.valid).toBe(1);
    expect(prev.body.yaApuntados).toHaveLength(1);
    expect(prev.body.yaApuntados[0]).toMatchObject({ amount: -12.5, iphone: { description: 'Café (iPhone)' } });
    const imp = await call('POST', '/api/finance/import-bbva', { accountId: cuenta, file: file(extracto) });
    expect(imp.body.imported).toBe(1);
    expect(ctx.repos.transactions.list()).toHaveLength(2);
    // Reimportar no duplica nada: el del iPhone ya lleva la huella del extracto.
    const otra = await call('POST', '/api/finance/import-bbva', { accountId: cuenta, file: file(extracto) });
    expect(otra.body).toMatchObject({ imported: 0, duplicates: 2 });
    expect(ctx.repos.transactions.list()).toHaveLength(2);
  });

  it('si se desmarca la coincidencia, se importan los dos', async () => {
    await enviar([mov({ cuenta, ...gasto })]);
    const extracto = bbvaStatement([{ fecha: dmy(hoy), concepto: 'Otro café', movimiento: 'Pago con tarjeta', importe: -12.5, disponible: 75 }]);
    const prev = await call('POST', '/api/finance/import-bbva?dryRun=true', { accountId: cuenta, file: file(extracto) });
    const clave = prev.body.yaApuntados[0].clave;
    const imp = await call('POST', '/api/finance/import-bbva', { accountId: cuenta, file: file(extracto), noEmparejar: [clave] });
    expect(imp.body.imported).toBe(1);
    expect(ctx.repos.transactions.list()).toHaveLength(2);
  });
});
