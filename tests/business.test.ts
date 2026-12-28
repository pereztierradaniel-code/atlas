// API de businessOS (paso 1 de tasks/business-os/PLAN.md): resumen de negocios, oficinas y avisos.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineQuery, QueryFn } from '../src/server/engine/engine';
import type { OfficeState } from '../src/shared/oficina';
import type { BusinessAtencion, BusinessOficinas, BusinessResumen } from '../src/shared/business';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { defaultFloors } from '../src/server/oficina/floors';
import { Office } from '../src/server/oficina/office';

const HOY = new Date('2026-12-10T12:00:00Z');
const HOST = { host: '127.0.0.1:4310' };

let dir: string;
let ctx: AppContext;
let datos: string;

const DATOS = {
  version: 1,
  demo: false,
  negocios: [{ id: 'hotel-demo', nombre: 'Hotel Demo', sector: 'Hotel', inicio: '2026-09-01' }],
  semanas: [
    // Mes anterior (ventana 12-oct … 10-nov).
    { negocioId: 'hotel-demo', red: 'instagram', semana: '2026-10-26', seguidores: 900, alcance: 700, impresiones: 1400 },
    // Ventana actual (11-nov … 10-dic).
    { negocioId: 'hotel-demo', red: 'instagram', semana: '2026-11-23', seguidores: 1000, alcance: 1400, impresiones: 2800 },
    { negocioId: 'hotel-demo', red: 'facebook', semana: '2026-11-30', seguidores: 200, alcance: 70, impresiones: 140 },
  ],
  publicaciones: [
    { negocioId: 'hotel-demo', fecha: '2026-12-01', estado: 'publicada' },
    { negocioId: 'hotel-demo', fecha: '2026-12-02', estado: 'idea' },
    { negocioId: 'hotel-demo', fecha: '2026-10-20', estado: 'publicada' },
  ],
  acciones: [{ negocioId: 'hotel-demo', fecha: '2026-12-01' }],
  ingresos: [
    { negocioId: 'hotel-demo', mes: '2026-12', importe: 300 },
    { negocioId: 'hotel-demo', mes: '2026-11', importe: 250 },
    { negocioId: 'hotel-demo', mes: '2026-10', importe: 999 },
  ],
  horas: [
    { negocioId: 'hotel-demo', fecha: '2026-12-10', horas: 2.5 },
    { negocioId: 'hotel-demo', fecha: '2026-11-10', horas: 4 },
  ],
};

// Claude inerte: ninguna prueba abre una sesión real.
const sinClaude: QueryFn = () => {
  const it = (async function* () {})();
  return { [Symbol.asyncIterator]: () => it, interrupt: async () => undefined, close: () => undefined } as EngineQuery;
};
let oficinasAbiertas: Office[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'business-'));
  datos = join(dir, 'datos.json');
  writeFileSync(datos, JSON.stringify(DATOS));
  ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: join(dir, 'cerebro'), businessDataPath: datos }), { now: () => HOY });
});
afterEach(() => {
  for (const o of oficinasAbiertas) o.shutdown();
  oficinasAbiertas = [];
  rmSync(dir, { recursive: true, force: true });
});

function montar() {
  const office = new Office(ctx, { queryFn: sinClaude, floors: defaultFloors({ OFICINA_STARTUP_DIR: join(dir, 'inv') }), recordDir: null });
  oficinasAbiertas.push(office);
  const app = createApp(ctx, { ai: null, office });
  const get = async <T>(url: string) => {
    const res = await app.request(url, { headers: HOST });
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };
  const post = (url: string, body: unknown) =>
    app.request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-personal-os': '1', ...HOST }, body: JSON.stringify(body) });
  return { office, app, get, post };
}

const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('GET /api/business/resumen', () => {
  it('devuelve los negocios con su estado y series de 30 días hasta hoy', async () => {
    const r = await montar().get<BusinessResumen>('/api/business/resumen');
    expect(r.disponible).toBe(true);
    expect(r.dias).toHaveLength(30);
    expect(r.dias[0]).toBe('2026-11-11');
    expect(r.dias[29]).toBe('2026-12-10');
    expect(r.negocios.map((n) => [n.id, n.estado])).toEqual([
      ['hotel-demo', 'activo'],
      ['startup', 'en-construccion'],
    ]);
    for (const m of Object.values(r.negocios[0]!.metricas)) {
      expect(m.serie).toHaveLength(30);
      expect(m.anterior.serie).toHaveLength(30);
    }
  });

  it('ingresos: el mes natural y el anterior, como en el Dashboard de negocios', async () => {
    const { ingresos } = (await montar().get<BusinessResumen>('/api/business/resumen')).negocios[0]!.metricas;
    expect(ingresos.total).toBe(300);
    expect(ingresos.anterior.total).toBe(250);
    expect(suma(ingresos.serie)).toBe(300);
    expect(ingresos.serie[20]).toBe(300); // 1 de diciembre
  });

  it('visualizaciones, seguidores, publicaciones y horas', async () => {
    const m = (await montar().get<BusinessResumen>('/api/business/resumen')).negocios[0]!.metricas;
    // Visualizaciones: el total es de siempre; el periodo y el anterior, de 30 días. Salen de «impresiones», no del alcance.
    expect([m.visualizaciones.total, m.visualizaciones.periodo, m.visualizaciones.anterior.total]).toEqual([4340, 2940, 1400]);
    expect(m.visualizaciones.serie[12]).toBe(400); // 23-nov: la semana repartida entre sus 7 días
    // Seguidores: último dato conocido de cada red, sumado.
    expect([m.seguidores.total, m.seguidores.anterior.total, m.seguidores.serie[0]]).toEqual([1200, 900, 900]);
    // Publicaciones: solo las publicadas; el total es de los últimos 7 días.
    expect([m.publicaciones.total, m.publicaciones.periodo, m.publicaciones.anterior.total]).toEqual([0, 1, 1]);
    expect(m.publicaciones.serie[20]).toBe(1);
    expect([m.horas.total, m.horas.anterior.total]).toEqual([2.5, 4]);
  });

  it('lo que nadie ha apuntado es null, no cero', async () => {
    const startup = (await montar().get<BusinessResumen>('/api/business/resumen')).negocios[1]!;
    expect(Object.values(startup.metricas).map((m) => m.total)).toEqual([null, null, null, null, null]);
  });

  it('no escribe en el archivo de datos', async () => {
    const antes = readFileSync(datos, 'utf8');
    await montar().get('/api/business/resumen');
    expect(readFileSync(datos, 'utf8')).toBe(antes);
  });

  it.each([
    ['no existe', null],
    ['no es JSON', '{ roto'],
    ['no tiene la forma esperada', '{"negocios": 3}'],
  ])('si el archivo %s, lo dice sin fallar ni enseñar rutas', async (_caso, contenido) => {
    if (contenido === null) rmSync(datos);
    else writeFileSync(datos, contenido);
    const r = await montar().get<BusinessResumen>('/api/business/resumen');
    expect(r.disponible).toBe(false);
    expect(r.negocios.map((n) => n.id)).toEqual(['startup']);
    expect(JSON.stringify(r)).not.toContain('datos.json');
  });

  it('rechaza un host ajeno, como el resto de la API', async () => {
    const res = await montar().app.request('/api/business/resumen', { headers: { host: 'otro.example.com' } });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('encargos de la Oficina con negocio', () => {
  it('guarda el negocio del encargo y las tareas sin él quedan en null', async () => {
    const { office, post } = montar();
    const con = await post('/api/oficina/startup/encargar', { text: 'Investiga la competencia', negocio: 'hotel-demo' });
    expect(con.status).toBe(202);
    const { tareaId } = (await con.json()) as { tareaId: string };
    expect(office.bus.store.tarea(tareaId)!.negocio).toBe('hotel-demo');
    const sin = (await (await post('/api/oficina/startup/encargar', { text: 'Otra cosa' })).json()) as { tareaId: string };
    expect(office.bus.store.tarea(sin.tareaId)!.negocio).toBeNull();
  });

  it('rechaza un negocio con caracteres raros', async () => {
    const { office, post } = montar();
    expect((await post('/api/oficina/startup/encargar', { text: 'x', negocio: '../secreto' })).status).toBe(400);
    expect(office.bus.store.tareas()).toHaveLength(0);
  });

  it('la columna se puede quitar (vuelta atrás de la migración)', () => {
    expect(() => ctx.db.exec('ALTER TABLE oficina_tareas DROP COLUMN negocio')).not.toThrow();
  });
});

describe('GET /api/business/oficinas', () => {
  const informes = () => {
    const carpeta = join(dir, 'inv', 'informes');
    mkdirSync(carpeta, { recursive: true });
    writeFileSync(join(carpeta, '2026-12-09 Hoteles.md'), '# Hoteles');
    writeFileSync(join(carpeta, '2026-11-24 Precios.md'), '# Precios');
    writeFileSync(join(carpeta, '2026-09-01 Antiguo.md'), '# Antiguo');
  };

  it('solo las oficinas que existen, con sus agentes y su estado', async () => {
    const { get } = montar();
    const r = await get<BusinessOficinas>('/api/business/oficinas');
    expect(r.oficinas.map((o) => [o.id, o.nombre])).toEqual([['startup', 'Investigación'], ['estudio-video', 'Estudio de vídeo']]);
    expect(r.oficinas[0]!.agentes.map((a) => a.id)).toEqual(['coordinador', 'buscador', 'clientes', 'viabilidad', 'critico']);
    expect(r.oficinas[0]!.agentes[0]).toMatchObject({ estado: 'descansando', tarea: null, negocio: null });
    expect(r.oficinas[0]!.investigaciones).toEqual([]);
    expect(r.avisos).toEqual([]);
  });

  it('da el avance de cada investigación en curso con su negocio', async () => {
    const { office, get } = montar();
    const { tarea } = office.bus.crearTarea({ planta: 'startup', origen: 'chat', instruccion: 'Competencia en Toledo', mensajeId: 'm1', negocio: 'hotel-demo' });
    office.bus.estadoTarea(tarea.id, 'ejecutando');
    office.bus.crearAgente({ id: 'a1', tareaId: tarea.id, rol: 'buscador', modelo: 'claude-haiku', instruccion: 'busca' });
    office.bus.crearAgente({ id: 'a2', tareaId: tarea.id, rol: 'critico', modelo: 'claude-haiku', instruccion: 'revisa' });
    office.bus.estadoAgente('a1', 'terminado');
    const [inv] = (await get<BusinessOficinas>('/api/business/oficinas')).oficinas[0]!.investigaciones;
    expect(inv).toMatchObject({ tareaId: tarea.id, titulo: 'Competencia en Toledo', negocio: 'hotel-demo' });
    expect(inv!.porcentaje).toBeGreaterThan(0);
    expect(inv!.porcentaje).toBeLessThan(100);
  });

  it('cuenta los informes entregados en las últimas 4 semanas (de lunes a domingo)', async () => {
    informes();
    const [oficina] = (await montar().get<BusinessOficinas>('/api/business/oficinas')).oficinas;
    expect(oficina!.informes).toEqual([
      { desde: '2026-11-16', total: 0, porNegocio: {} },
      { desde: '2026-11-23', total: 1, porNegocio: {} },
      { desde: '2026-11-30', total: 0, porNegocio: {} },
      { desde: '2026-12-07', total: 1, porNegocio: {} },
    ]);
  });

  it('atribuye el informe al negocio de su tarea', async () => {
    const carpeta = join(dir, 'cerebro', 'Investigaciones');
    mkdirSync(carpeta, { recursive: true });
    const { office, get } = montar();
    const { tarea } = office.bus.crearTarea({ planta: 'startup', origen: 'chat', instruccion: 'x', mensajeId: 'm1', negocio: 'hotel-demo' });
    office.bus.estadoTarea(tarea.id, 'terminada', { nota: 'Investigaciones/2026-12-08-hoteles.md' });
    writeFileSync(join(carpeta, '2026-12-08-hoteles.md'), `---\ntitulo: "Hoteles"\ntarea: ${tarea.id}\n---\n`);
    const r = await get<BusinessOficinas>('/api/business/oficinas');
    expect(r.oficinas[0]!.informes.at(-1)).toMatchObject({ total: 1, porNegocio: { 'hotel-demo': 1 } });
    expect(r.avisos).toEqual([expect.objectContaining({ tipo: 'informe', informeId: '2026-12-08-hoteles', negocio: 'hotel-demo' })]);
  });

  it('avisa de los informes recientes sin leer hasta que se marcan como leídos', async () => {
    informes();
    const { get, post } = montar();
    const { avisos } = await get<BusinessOficinas>('/api/business/oficinas');
    expect(avisos).toEqual([expect.objectContaining({ tipo: 'informe', piso: 'startup', informeId: '2026-12-09 Hoteles' })]);
    expect((await post('/api/business/informes/leido', { piso: 'startup', id: '2026-12-09 Hoteles' })).status).toBe(200);
    expect((await get<BusinessOficinas>('/api/business/oficinas')).avisos).toEqual([]);
  });

  it('marcar como leído valida el piso y el informe', async () => {
    informes();
    const { post } = montar();
    expect((await post('/api/business/informes/leido', { piso: 'startup', id: 'no-existe' })).status).toBe(404);
    expect((await post('/api/business/informes/leido', { piso: 'nada', id: '2026-12-09 Hoteles' })).status).toBe(404);
    expect((await post('/api/business/informes/leido', { piso: 'startup' })).status).toBe(400);
  });

  it('avisa de los agentes que esperan aprobación', async () => {
    const { office, get } = montar();
    const base = office.state();
    const conPermiso: OfficeState = {
      floors: base.floors.map((f) =>
        f.id === 'startup'
          ? { ...f, chat: { ...f.chat!, pending: [{ id: 'p1', tool: 'Bash', summary: 'Ejecutar un script', at: HOY.toISOString() }] } }
          : f,
      ),
    };
    office.state = () => conPermiso;
    const { avisos } = await get<BusinessOficinas>('/api/business/oficinas');
    expect(avisos).toEqual([{ id: 'permiso:p1', tipo: 'aprobacion', piso: 'startup', texto: 'Ejecutar un script', at: HOY.toISOString(), negocio: null }]);
  });
});

describe('GET /api/business/atencion', () => {
  it('devuelve solo los avisos, los mismos que /oficinas', async () => {
    mkdirSync(join(dir, 'inv', 'informes'), { recursive: true });
    writeFileSync(join(dir, 'inv', 'informes', '2026-12-09 Hoteles.md'), '# Hoteles');
    const { get } = montar();
    const r = await get<BusinessAtencion>('/api/business/atencion');
    expect(Object.keys(r)).toEqual(['avisos']);
    expect(r.avisos).toEqual((await get<BusinessOficinas>('/api/business/oficinas')).avisos);
    expect(r.avisos).toEqual([expect.objectContaining({ tipo: 'informe', informeId: '2026-12-09 Hoteles' })]);
  });

  it('sin nada pendiente, lista vacía', async () => {
    expect(await montar().get<BusinessAtencion>('/api/business/atencion')).toEqual({ avisos: [] });
  });
});

describe('GET /api/business/dashboard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('dice si el Dashboard de negocios responde y en qué dirección', async () => {
    const pedidas: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      pedidas.push(String(url));
      return new Response('ok');
    });
    const r = await montar().get<{ encendido: boolean; url: string }>('/api/business/dashboard');
    expect(r).toEqual({ encendido: true, url: 'http://127.0.0.1:4320' });
    expect(pedidas).toEqual(['http://127.0.0.1:4320/']);
  });

  it('apagado si no contesta', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('ECONNREFUSED');
    });
    const r = await montar().get<{ encendido: boolean }>('/api/business/dashboard');
    expect(r.encendido).toBe(false);
  });
});
