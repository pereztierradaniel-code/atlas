import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/server/db/db';
import { idemKey, normalizarInstruccion, TaskStore } from '../src/server/oficina/tareas/almacen';
import { TaskBus } from '../src/server/oficina/tareas/bus';

const reloj = () => {
  let t = Date.parse('2026-11-21T10:00:00.000Z');
  return () => new Date((t += 1000));
};

const nueva = { planta: 'startup', origen: 'atlas' as const, instruccion: 'Investiga el mercado de las patatas', mensajeId: 'msg-1' };

describe('migración 9', () => {
  it('crea las tablas de tareas, agentes, eventos, OpenRouter y rutinas', () => {
    const db = openDatabase(':memory:');
    const tablas = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    for (const t of ['oficina_tareas', 'oficina_agentes', 'oficina_eventos', 'or_modelos_stats', 'or_cambios', 'rutinas']) expect(tablas).toContain(t);
    expect(() =>
      db.prepare("INSERT INTO oficina_tareas (id, planta, origen, instruccion, idem_key, estado, created_at) VALUES ('x','startup','atlas','a','k','rara','t')").run(),
    ).toThrow();
    db.prepare("INSERT INTO rutinas (id, nombre, hora, frecuencia, instruccion, planta, created_at, updated_at) VALUES ('r','R','08:30','diaria','hola','piso-3','t','t')").run();
    expect(db.prepare("SELECT activa, recuperar_perdidas, perfil FROM rutinas WHERE id = 'r'").get()).toEqual({ activa: 0, recuperar_perdidas: 0, perfil: 'gratuito' });
    for (const hora of ['24:00', '29:59', '8:30']) {
      expect(() => db.prepare("INSERT INTO rutinas (id, nombre, hora, frecuencia, instruccion, planta, created_at, updated_at) VALUES (?,'R',?,'diaria','hola','piso-3','t','t')").run(`r-${hora}`, hora), hora).toThrow();
    }
    db.prepare("INSERT INTO rutinas (id, nombre, hora, frecuencia, instruccion, planta, created_at, updated_at) VALUES ('r2','R','23:59','diaria','hola','piso-3','t','t')").run();
  });
});

describe('TaskStore', () => {
  it('la clave anti-duplicados ignora mayúsculas, tildes y espacios, pero no el mensaje ni la planta', () => {
    expect(normalizarInstruccion('  Investigá   el MERCADO ')).toBe('investiga el mercado');
    expect(idemKey('startup', 'Hola  Mundo', 'm1')).toBe(idemKey('startup', 'hola mundo', 'm1'));
    expect(idemKey('startup', 'hola', 'm1')).not.toBe(idemKey('startup', 'hola', 'm2'));
    expect(idemKey('startup', 'hola', 'm1')).not.toBe(idemKey('piso-2', 'hola', 'm1'));
    expect(idemKey('a', 'b', 'c')).toMatch(/^[0-9a-f]{64}$/);
    expect(idemKey('startup', 'a|b', 'c')).not.toBe(idemKey('startup', 'a', 'b|c'));
  });

  it('la misma idem_key no crea dos tareas: el segundo INSERT devuelve la existente', () => {
    const store = new TaskStore(openDatabase(':memory:'), reloj());
    const a = store.crearTarea(nueva);
    const b = store.crearTarea({ ...nueva, instruccion: '  investiga el MERCADO de las patatas ' });
    expect(a.nueva).toBe(true);
    expect(b.nueva).toBe(false);
    expect(b.tarea.id).toBe(a.tarea.id);
    expect(store.tareas()).toHaveLength(1);
    expect(store.crearTarea({ ...nueva, mensajeId: 'msg-2' }).nueva).toBe(true);
    expect(store.tareas()).toHaveLength(2);
  });

  it('pone las fechas al empezar y al acabar, y guarda el checkpoint como JSON', () => {
    const store = new TaskStore(openDatabase(':memory:'), reloj());
    const { tarea } = store.crearTarea(nueva);
    expect(tarea).toMatchObject({ estado: 'pendiente', startedAt: null, endedAt: null, tokens: 0, atlasAvisado: false });
    const ej = store.cambiarEstadoTarea(tarea.id, 'ejecutando', { checkpoint: { fase: 2 } })!;
    expect(ej.startedAt).not.toBeNull();
    expect(ej.checkpoint).toEqual({ fase: 2 });
    expect(store.sumarTokens(tarea.id, 1200)).toBe(1200);
    const fin = store.cambiarEstadoTarea(tarea.id, 'terminada', { nota: 'Oficina/Investigación/x.md', atlasAvisado: true })!;
    expect(fin).toMatchObject({ estado: 'terminada', nota: 'Oficina/Investigación/x.md', atlasAvisado: true, startedAt: ej.startedAt });
    expect(fin.endedAt).not.toBeNull();
    expect(() => store.cambiarEstadoTarea(tarea.id, 'rara' as never)).toThrow();
  });

  it('guarda agentes con sus dependencias y el historial de eventos', () => {
    const store = new TaskStore(openDatabase(':memory:'), reloj());
    const { tarea } = store.crearTarea(nueva);
    const a = store.crearAgente({ id: 'a1', tareaId: tarea.id, rol: 'buscador', modelo: 'claude-haiku', instruccion: 'busca' });
    const b = store.crearAgente({ tareaId: tarea.id, rol: 'redactor', modelo: 'or:auto', instruccion: 'redacta', dependeDe: ['a1'], estado: 'esperando' });
    expect(b).toMatchObject({ estado: 'esperando', dependeDe: ['a1'], tokensIn: 0, revisiones: 0 });
    store.cambiarEstadoAgente(a.id, 'terminado', { resultado: 'datos', tokensIn: 10, tokensOut: 20, coste: 0.01 });
    expect(store.agentesDeTarea(tarea.id).map((x) => [x.id, x.estado])).toEqual([
      ['a1', 'terminado'],
      [b.id, 'esperando'],
    ]);
    store.registrarEvento(tarea.id, 'a1', 'herramienta', 'WebSearch');
    store.registrarEvento(tarea.id, null, 'nota', 'plan listo');
    expect(store.eventos(tarea.id).map((e) => e.tipo)).toEqual(['herramienta', 'nota']);
    expect(store.eventos(tarea.id, { agenteId: 'a1' })).toHaveLength(1);
  });

  it('los resultados se leen después de recrear el contexto con la misma base de datos', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oficina-tareas-'));
    const ruta = join(dir, 'os.db');
    try {
      const db1 = openDatabase(ruta);
      const s1 = new TaskStore(db1);
      const { tarea } = s1.crearTarea(nueva);
      s1.crearAgente({ id: 'a1', tareaId: tarea.id, rol: 'buscador', modelo: 'claude-haiku', instruccion: 'busca' });
      s1.cambiarEstadoAgente('a1', 'terminado', { resultado: 'las patatas suben' });
      db1.close();

      const db2 = openDatabase(ruta);
      const s2 = new TaskStore(db2);
      expect(s2.tarea(tarea.id)).toMatchObject({ instruccion: nueva.instruccion, estado: 'pendiente' });
      expect(s2.agente('a1')).toMatchObject({ estado: 'terminado', resultado: 'las patatas suben' });
      expect(s2.crearTarea(nueva).nueva).toBe(false);
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('TaskBus', () => {
  it('primero escribe en la base de datos y después emite', () => {
    const store = new TaskStore(openDatabase(':memory:'), reloj());
    const bus = new TaskBus(store);
    const vistos: string[] = [];
    bus.on('tarea:creada', ({ tarea }) => {
      vistos.push('creada');
      expect(store.tarea(tarea.id)).not.toBeNull();
    });
    bus.on('tarea:estado', ({ tarea, antes }) => {
      vistos.push(`${antes}->${tarea.estado}`);
      expect(store.tarea(tarea.id)!.estado).toBe(tarea.estado);
    });
    bus.on('tarea:terminada', () => vistos.push('terminada'));
    bus.on('tarea:fallida', () => vistos.push('fallida'));
    bus.on('agente:estado', ({ agente, antes }) => {
      vistos.push(`agente ${antes ?? 'nuevo'}->${agente.estado}`);
      expect(store.agente(agente.id)!.estado).toBe(agente.estado);
    });

    const { tarea } = bus.crearTarea(nueva);
    bus.crearTarea(nueva); // repetida: no avisa otra vez
    bus.estadoTarea(tarea.id, 'ejecutando');
    const ag = bus.crearAgente({ tareaId: tarea.id, rol: 'buscador', modelo: 'claude-haiku', instruccion: 'busca' });
    bus.estadoAgente(ag.id, 'ejecutando');
    bus.estadoTarea(tarea.id, 'terminada', { resumen: 'hecho' });
    expect(vistos).toEqual(['creada', 'pendiente->ejecutando', 'agente nuevo->pendiente', 'agente pendiente->ejecutando', 'ejecutando->terminada', 'terminada']);
    expect(store.eventos(tarea.id).map((e) => e.tipo)).toEqual(['creada', 'estado:ejecutando', 'estado:pendiente', 'estado:ejecutando', 'estado:terminada']);
  });

  it('un oyente que falla no rompe la escritura ni a los demás; dejar de escuchar funciona', () => {
    const store = new TaskStore(openDatabase(':memory:'), reloj());
    const bus = new TaskBus(store);
    const err = console.error;
    console.error = () => undefined;
    try {
      let llamadas = 0;
      bus.on('tarea:creada', () => {
        throw new Error('roto');
      });
      const off = bus.on('tarea:creada', () => llamadas++);
      expect(bus.crearTarea(nueva).nueva).toBe(true);
      off();
      bus.crearTarea({ ...nueva, mensajeId: 'msg-2' });
      expect(llamadas).toBe(1);
      expect(store.tareas()).toHaveLength(2);
      expect(bus.estadoTarea('no-existe', 'fallida')).toBeNull();
    } finally {
      console.error = err;
    }
  });
});
