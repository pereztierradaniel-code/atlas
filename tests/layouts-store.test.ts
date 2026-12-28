import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { CLASSIC_ITEMS } from '../src/shared/logic/layouts';
import { layoutItemSchema } from '../src/shared/schemas';

// Robustez del almacén de diseños (kv 'homeLayouts') y límites de la API: docs/INICIO-PERSONALIZABLE.md

let ctx: AppContext;
let app: Hono;

const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const win = (id: string, x: number, y: number, w = 6, h = 4, type = 'news') => ({ id, type, x, y, w, h, config: {} });

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  app = createApp(ctx, { ai: null });
});

describe('datos guardados corruptos o antiguos en homeLayouts', () => {
  it('si layouts no es una lista, devuelve «Clásico» activo sin romper', async () => {
    ctx.kv.set('homeLayouts', { activeId: 'x', layouts: 'roto' });
    const r = await call('GET', '/api/layouts');
    expect(r.status).toBe(200);
    expect(r.body.activeId).toBe('clasico');
    expect(r.body.layouts).toHaveLength(1);
    expect(r.body.layouts[0]).toMatchObject({ id: 'clasico', name: 'Clásico', items: CLASSIC_ITEMS });
  });

  it('si el valor guardado no es ni un objeto, devuelve «Clásico»', async () => {
    ctx.kv.set('homeLayouts', 42);
    const r = await call('GET', '/api/layouts');
    expect(r.status).toBe(200);
    expect(r.body.layouts.map((l: { id: string }) => l.id)).toEqual(['clasico']);
  });

  it('activeId que no apunta a ningún diseño pasa a «clasico»', async () => {
    ctx.kv.set('homeLayouts', { activeId: 'no-existe', layouts: [{ id: 'clasico', name: 'Clásico', items: CLASSIC_ITEMS }] });
    const r = await call('GET', '/api/layouts');
    expect(r.body.activeId).toBe('clasico');
  });

  it('descarta las ventanas de tipo desconocido, fuera de rango o que se solapan, y conserva las válidas', async () => {
    ctx.kv.set('homeLayouts', {
      activeId: 'mio',
      layouts: [
        { id: 'clasico', name: 'Clásico', items: CLASSIC_ITEMS },
        {
          id: 'mio',
          name: 'Mío',
          items: [win('ok', 0, 0), { ...win('raro', 6, 0), type: 'tipo-que-ya-no-existe' }, win('fuera', 10, 4, 6), win('pisa', 3, 1), win('ok2', 6, 0)],
        },
      ],
    });
    const r = await call('GET', '/api/layouts');
    expect(r.status).toBe(200);
    expect(r.body.activeId).toBe('mio');
    const mio = r.body.layouts.find((l: { id: string }) => l.id === 'mio');
    expect(mio.items.map((i: { id: string }) => i.id)).toEqual(['ok', 'ok2']);
  });

  it('descarta los diseños sin id o nombre válidos y añade «Clásico» si falta', async () => {
    ctx.kv.set('homeLayouts', { activeId: 'b', layouts: [{ id: 'a' }, null, { id: 'b', name: 'Bueno', items: [win('x', 0, 0)] }] });
    const r = await call('GET', '/api/layouts');
    expect(r.body.layouts.map((l: { id: string }) => l.id)).toEqual(['clasico', 'b']);
    expect(r.body.activeId).toBe('b');
  });

  it('con datos corruptos se puede seguir creando diseños', async () => {
    ctx.kv.set('homeLayouts', { activeId: 3, layouts: [{ id: 'clasico', name: 'Clásico', items: 'mal' }] });
    const r = await call('POST', '/api/layouts', { name: 'Nuevo', template: 2 });
    expect(r.status).toBe(201);
    const all = await call('GET', '/api/layouts');
    expect(all.body.layouts.map((l: { name: string }) => l.name)).toEqual(['Clásico', 'Nuevo']);
  });
});

describe('límites de config de una ventana', () => {
  it('acepta hasta 10 claves escalares', () => {
    const config = Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`k${k}`, k % 2 ? 'texto' : k]));
    expect(layoutItemSchema.safeParse({ ...win('a', 0, 0), config: { ...config, k9: null } }).success).toBe(true);
  });
  it('rechaza más de 10 claves', () => {
    const config = Object.fromEntries(Array.from({ length: 11 }, (_, k) => [`k${k}`, true]));
    expect(layoutItemSchema.safeParse({ ...win('a', 0, 0), config }).success).toBe(false);
  });
  it('rechaza claves de más de 40 caracteres', () => {
    expect(layoutItemSchema.safeParse({ ...win('a', 0, 0), config: { ['k'.repeat(41)]: 1 } }).success).toBe(false);
  });
  it('rechaza textos de más de 200 caracteres y valores no escalares', () => {
    expect(layoutItemSchema.safeParse({ ...win('a', 0, 0), config: { t: 'x'.repeat(201) } }).success).toBe(false);
    expect(layoutItemSchema.safeParse({ ...win('a', 0, 0), config: { o: { anidado: 1 } } }).success).toBe(false);
    expect(layoutItemSchema.safeParse({ ...win('a', 0, 0), config: { l: [1, 2] } }).success).toBe(false);
  });
  it('la API responde 400 a una config demasiado grande', async () => {
    const r = await call('POST', '/api/layouts', { name: 'Grande', items: [{ ...win('a', 0, 0), config: { t: 'x'.repeat(5000) } }] });
    expect(r.status).toBe(400);
  });
});

describe('duplicar: nombre de la copia', () => {
  it('recorta el nombre base para que « (copia)» quepa en 60 caracteres', async () => {
    const long = 'N'.repeat(60);
    const created = await call('POST', '/api/layouts', { name: long, template: 1 });
    const r = await call('POST', `/api/layouts/${created.body.id}/duplicate`, {});
    expect(r.status).toBe(201);
    expect(r.body.name).toHaveLength(60);
    expect(r.body.name.endsWith(' (copia)')).toBe(true);
  });
  it('si la copia ya existe numera « (copia 2)», « (copia 3)»…', async () => {
    const created = await call('POST', '/api/layouts', { name: 'Panel', template: 1 });
    const a = await call('POST', `/api/layouts/${created.body.id}/duplicate`, {});
    const b = await call('POST', `/api/layouts/${created.body.id}/duplicate`, {});
    const c = await call('POST', `/api/layouts/${created.body.id}/duplicate`, {});
    expect([a.status, b.status, c.status]).toEqual([201, 201, 201]);
    expect([a.body.name, b.body.name, c.body.name]).toEqual(['Panel (copia)', 'Panel (copia 2)', 'Panel (copia 3)']);
  });
  it('la numeración también recorta el nombre base', async () => {
    const long = 'M'.repeat(60);
    const created = await call('POST', '/api/layouts', { name: long, template: 1 });
    await call('POST', `/api/layouts/${created.body.id}/duplicate`, {});
    const r = await call('POST', `/api/layouts/${created.body.id}/duplicate`, {});
    expect(r.status).toBe(201);
    expect(r.body.name).toHaveLength(60);
    expect(r.body.name.endsWith(' (copia 2)')).toBe(true);
  });
});
