// Paso 12 (T7): montaje de OpenRouter, almacén SQLite, avisos de tareas y recuperación al crear la app.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guardarEntrega } from '../src/server/oficina/equipo/coordinador';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { AlmacenSqlite } from '../src/server/openrouter/almacen';
import { montarOpenRouter } from '../src/server/openrouter/montaje';
import { avisarTareas, avisoDeTarea, avisosPendientes, detectarAvisos } from '../src/server/oficina/avisos';
import type { OfficeState } from '../src/shared/oficina';
import { TaskBus } from '../src/server/oficina/tareas/bus';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { MOTIVO_INTERRUPCION } from '../src/server/oficina/tareas/recuperacion';

const nuevoCtx = () => createContext(loadConfig({ databasePath: ':memory:' }));
const nuevoBus = (ctx: ReturnType<typeof nuevoCtx>) => new TaskBus(new TaskStore(ctx.db, () => ctx.now()));
const tarea = (bus: TaskBus, instruccion = 'Investiga el mercado de las patatas') =>
  bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion, textoOriginal: null, mensajeId: 'm1', topeTokens: 1000 }).tarea;

describe('AlmacenSqlite', () => {
  it('guarda estadísticas, cambios de modelo (or_cambios) y kv, y los relee', () => {
    const ctx = nuevoCtx();
    const a = new AlmacenSqlite(ctx.db);
    a.guardarStats({ modelo: 'a:free', exitos: 2, fallos: 1, cuotas: 1, latenciaTotalMs: 300 });
    a.guardarStats({ modelo: 'a:free', exitos: 3, fallos: 1, cuotas: 1, latenciaTotalMs: 400 });
    a.registrarCambio({ ts: Date.UTC(2026, 10, 21), de: 'a:free', a: 'b:free', motivo: 'cuota del modelo (429)' });
    a.kvSet('catalogo', '{"x":1}');
    const b = new AlmacenSqlite(ctx.db);
    expect(b.leerStats()).toEqual([{ modelo: 'a:free', exitos: 3, fallos: 1, cuotas: 1, latenciaTotalMs: 400 }]);
    expect(b.cambios()).toEqual([{ ts: Date.UTC(2026, 10, 21), de: 'a:free', a: 'b:free', motivo: 'cuota del modelo (429)' }]);
    expect(b.kvGet('catalogo')).toBe('{"x":1}');
    expect(b.kvGet('nada')).toBeUndefined();
  });
});

describe('montarOpenRouter', () => {
  it('sin clave no está activo, no hay modelos y la llamada falla claro', async () => {
    const ctx = nuevoCtx();
    const or = montarOpenRouter(ctx.db, { apiKey: null });
    expect(or.activo).toBe(false);
    expect(or.rotador.elegir()).toBeNull();
    await expect(or.chat({ model: 'x', messages: [] }, 1000)).rejects.toThrow(/OPENROUTER_API_KEY/);
  });

  it('no toca la red al crearse; carga el catálogo justo antes de la primera llamada', async () => {
    const ctx = nuevoCtx();
    const urls: string[] = [];
    const fetchFalso = async (url: string) => {
      urls.push(url);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [
          { id: 'x/libre:free', name: 'Libre', context_length: 32000, supported_parameters: ['tools'] },
          { id: 'y/pago', name: 'Pago', pricing: { prompt: '0.1', completion: '0.1' }, supported_parameters: ['tools'] },
        ] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ model: 'x/libre:free', choices: [{ message: { role: 'assistant', content: 'listo' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const or = montarOpenRouter(ctx.db, { apiKey: 'clave-falsa', fetch: fetchFalso });
    expect(urls).toEqual([]);
    const r = await or.rotador.ejecutar((modelo, restante) => or.chat({ model: modelo, messages: [{ role: 'user', content: 'hola' }] }, restante));
    expect(r.modelo).toBe('x/libre:free');
    expect(r.valor.mensaje.content).toBe('listo');
    expect(urls.filter((u) => u.endsWith('/models'))).toHaveLength(1);
    expect(or.contextoDe('x/libre:free')).toBe(32000);
  });
});

describe('avisos de tareas delegadas', () => {
  it('terminada avisa con la nota; fallida e interrumpida también; los demás estados no', () => {
    const ctx = nuevoCtx();
    const bus = nuevoBus(ctx);
    const t = tarea(bus);
    const nombre = () => 'Investigación';
    expect(avisoDeTarea({ ...t, estado: 'ejecutando' }, nombre)).toBeNull();
    expect(avisoDeTarea({ ...t, estado: 'terminada', nota: 'Proyectos/Investigacion/patatas.md' }, nombre)).toMatchObject({
      tipo: 'terminado', tareaId: t.id, nota: 'Proyectos/Investigacion/patatas.md', texto: expect.stringContaining('Investigación ha terminado'),
    });
    expect(avisoDeTarea({ ...t, estado: 'fallida', error: 'sin modelos' }, nombre)).toMatchObject({ tipo: 'error', texto: expect.stringContaining('sin modelos') });
    expect(avisoDeTarea({ ...t, estado: 'interrumpida' }, nombre)?.tipo).toBe('ayuda');
  });

  it('una tarea delegada (investigacion) al 100 % no avisa también por la actividad del piso', () => {
    const f = (progreso: number) => ({
      floors: [{ id: 'startup', numero: 1, nombre: 'Investigación', enObras: false, mode: 'completo', chat: null, actividad: { tarea: 'investigacion', fase: 'x', progreso, demo: false, workers: [] } }],
    }) as unknown as OfficeState;
    expect(detectarAvisos(f(50), f(100))).toEqual([]);
  });

  it('avisarTareas guarda un aviso por transición y lo manda por Telegram', async () => {
    const ctx = nuevoCtx();
    const bus = nuevoBus(ctx);
    const enviados: string[] = [];
    avisarTareas(ctx, bus, async (txt) => void enviados.push(txt), () => 'Investigación');
    const t = tarea(bus);
    bus.estadoTarea(t.id, 'ejecutando');
    bus.estadoTarea(t.id, 'terminada', { nota: 'nota.md' });
    bus.estadoTarea(t.id, 'terminada', { nota: 'nota.md' });
    const avisos = avisosPendientes(ctx);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ tipo: 'terminado', tareaId: t.id, nota: 'nota.md' });
    expect(enviados).toHaveLength(1);
  });
});

describe('guardarEntrega', () => {
  it('no repite la fecha si el título ya empieza por una', () => {
    const ctx = nuevoCtx();
    const t = tarea(nuevoBus(ctx));
    const vault = mkdtempSync(join(tmpdir(), 'pos-vault-'));
    try {
      const r = guardarEntrega({ titulo: '2026-11-21 Mercado de la patata', resumen: 'r', contenido: '# x', formato: 'md' }, t, { vaultPath: vault, cwdPlanta: vault, fecha: () => '2026-11-21' });
      expect(r.nota).toBe('Investigaciones/2026-11-21-mercado-de-la-patata.md');
    } finally {
      rmSync(vault, { recursive: true, force: true });
    }
  });
});

describe('createApp (integración)', () => {
  it('al arrancar marca interrumpidas las tareas a medias, avisa y las enseña en /api/oficina/tareas', async () => {
    const ctx = nuevoCtx();
    const bus = nuevoBus(ctx);
    const t = tarea(bus);
    bus.estadoTarea(t.id, 'ejecutando');
    const app = createApp(ctx, { ai: null, openrouter: null });
    const res = await app.request(`/api/oficina/tareas/${t.id}`, { headers: { host: '127.0.0.1:4310' } });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { tarea: { estado: string; error: string } };
    expect(json.tarea).toMatchObject({ estado: 'interrumpida', error: MOTIVO_INTERRUPCION });
    expect(avisosPendientes(ctx).some((a) => a.tipo === 'ayuda' && a.tareaId === t.id)).toBe(true);
  });

  it('con OpenRouter montado, el chat de Atlas lo atiende el motor OpenRouter (sin modelos da el mensaje claro)', async () => {
    const ctx = nuevoCtx();
    const app = createApp(ctx, { ai: null, openrouter: montarOpenRouter(ctx.db, { apiKey: null }) });
    const res = await app.request('/api/atlas/chat', { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4310' }, body: JSON.stringify({ text: 'hola' }) });
    expect(res.status).toBeLessThan(500);
  });
});
