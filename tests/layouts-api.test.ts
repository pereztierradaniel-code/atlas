import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { CLASSIC_ITEMS } from '../src/shared/logic/layouts';

// Especificacion de la API de diseños del Inicio: docs/INICIO-PERSONALIZABLE.md

let ctx: AppContext;
let app: Hono;

const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };

async function call(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const fourWindows = [
  { id: 'p', type: 'project-progress', x: 0, y: 0, w: 6, h: 4, config: {} },
  { id: 'g', type: 'godeye', x: 6, y: 0, w: 6, h: 4, config: { view: 'trafico' } },
  { id: 'c', type: 'brain', x: 0, y: 4, w: 6, h: 4, config: {} },
  { id: 'b', type: 'bank-chart', x: 6, y: 4, w: 6, h: 4, config: { chart: 'gastos-ingresos', months: 6 } },
];

beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
  app = createApp(ctx, { ai: null });
});

describe('GET /api/layouts', () => {
  it('sin nada guardado devuelve solo «Clásico», activo y con las tarjetas de siempre', async () => {
    const r = await call('GET', '/api/layouts');
    expect(r.status).toBe(200);
    expect(r.body.activeId).toBe('clasico');
    expect(r.body.layouts).toHaveLength(1);
    expect(r.body.layouts[0]).toMatchObject({ id: 'clasico', name: 'Clásico' });
    expect(r.body.layouts[0].items).toEqual(CLASSIC_ITEMS);
  });
});

describe('crear diseños', () => {
  it('crea un diseño desde la plantilla de 4 ventanas (201)', async () => {
    const r = await call('POST', '/api/layouts', { name: 'Mi panel', template: 4 });
    expect(r.status).toBe(201);
    expect(r.body.name).toBe('Mi panel');
    expect(r.body.id).not.toBe('clasico');
    expect(r.body.items).toHaveLength(4);
  });
  it('crea un diseño con ventanas propias y lo devuelve en la lista', async () => {
    const created = await call('POST', '/api/layouts', { name: 'Ejemplo de Dani', items: fourWindows });
    const list = await call('GET', '/api/layouts');
    const saved = list.body.layouts.find((l: { id: string }) => l.id === created.body.id);
    expect(saved.items).toEqual(fourWindows);
  });
  it('recorta el nombre y rechaza uno vacío (400 con el campo name)', async () => {
    expect((await call('POST', '/api/layouts', { name: '  Finanzas  ', template: 2 })).body.name).toBe('Finanzas');
    const r = await call('POST', '/api/layouts', { name: '   ', template: 2 });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.details.fields)).toContain('name');
  });
  it('rechaza un nombre repetido sin distinguir mayúsculas (409)', async () => {
    await call('POST', '/api/layouts', { name: 'Mañana', template: 1 });
    expect((await call('POST', '/api/layouts', { name: 'MAÑANA', template: 1 })).status).toBe(409);
    expect((await call('POST', '/api/layouts', { name: 'clásico', template: 1 })).status).toBe(409);
  });
  it('rechaza ventanas solapadas (400)', async () => {
    const bad = [fourWindows[0], { ...fourWindows[1], x: 3 }];
    expect((await call('POST', '/api/layouts', { name: 'Malo', items: bad })).status).toBe(400);
  });
  it('no deja tener más de 20 diseños (409)', async () => {
    for (let k = 1; k < 20; k++) expect((await call('POST', '/api/layouts', { name: `D${k}`, template: 1 })).status).toBe(201);
    expect((await call('POST', '/api/layouts', { name: 'D20', template: 1 })).status).toBe(409);
  });
});

describe('editar, duplicar y borrar', () => {
  it('renombra y cambia las ventanas con PATCH', async () => {
    const { body } = await call('POST', '/api/layouts', { name: 'Uno', template: 1 });
    const r = await call('PATCH', `/api/layouts/${body.id}`, { name: 'Finanzas', items: fourWindows });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: body.id, name: 'Finanzas', items: fourWindows });
  });
  it('PATCH de un diseño que no existe da 404', async () => {
    expect((await call('PATCH', '/api/layouts/no-existe', { name: 'X' })).status).toBe(404);
  });
  it('duplica un diseño con «(copia)» y un id nuevo (201)', async () => {
    const { body } = await call('POST', '/api/layouts', { name: 'Finanzas', items: fourWindows });
    const r = await call('POST', `/api/layouts/${body.id}/duplicate`, {});
    expect(r.status).toBe(201);
    expect(r.body.name).toBe('Finanzas (copia)');
    expect(r.body.id).not.toBe(body.id);
    expect(r.body.items).toEqual(fourWindows);
  });
  it('borra un diseño (204) y, si era el activo, vuelve a «Clásico»', async () => {
    const { body } = await call('POST', '/api/layouts', { name: 'Temporal', template: 2 });
    await call('PUT', '/api/layouts/active', { id: body.id });
    expect((await call('DELETE', `/api/layouts/${body.id}`)).status).toBe(204);
    const list = await call('GET', '/api/layouts');
    expect(list.body.activeId).toBe('clasico');
    expect(list.body.layouts.map((l: { id: string }) => l.id)).toEqual(['clasico']);
  });
  it('«Clásico» no se puede borrar (409)', async () => {
    expect((await call('DELETE', '/api/layouts/clasico')).status).toBe(409);
  });
});

describe('diseño activo y restablecer', () => {
  it('cambia el diseño activo', async () => {
    const { body } = await call('POST', '/api/layouts', { name: 'Mañana', template: 3 });
    expect((await call('PUT', '/api/layouts/active', { id: body.id })).status).toBe(200);
    expect((await call('GET', '/api/layouts')).body.activeId).toBe(body.id);
  });
  it('activar un diseño que no existe da 404', async () => {
    expect((await call('PUT', '/api/layouts/active', { id: 'no-existe' })).status).toBe(404);
  });
  it('«Clásico» se puede modificar y restablecer a su forma original', async () => {
    await call('PATCH', '/api/layouts/clasico', { items: fourWindows });
    const r = await call('POST', '/api/layouts/clasico/reset');
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual(CLASSIC_ITEMS);
  });
});

describe('persistencia', () => {
  it('los diseños y el activo siguen ahí al reiniciar el servidor (misma base de datos)', async () => {
    const { body } = await call('POST', '/api/layouts', { name: 'Persistente', items: fourWindows });
    await call('PUT', '/api/layouts/active', { id: body.id });
    app = createApp(ctx, { ai: null });
    const list = await call('GET', '/api/layouts');
    expect(list.body.activeId).toBe(body.id);
    expect(list.body.layouts.find((l: { id: string }) => l.id === body.id).items).toEqual(fourWindows);
  });
});
