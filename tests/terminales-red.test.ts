import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { openDatabase, type DB } from '../src/server/db/db';
import { RedStore } from '../src/server/terminales/redes';
import {
  MAX_NODOS_RED,
  PLANTILLAS_RED_FIJAS,
  alternarDoble,
  capasDe,
  conectar,
  invertirLinea,
  leerCapas,
  lineasCompletas,
  normalizarRed,
  nodosDeCapas,
  plantillaDeRed,
  quitarLinea,
  quitarNodo,
  redDePlantilla,
  type LineaRed,
  type NodoRed,
} from '../src/shared/redes';
import { capaEnX, colocar, curvaEntre, distanciaACurva, hebrasDe, puntoEnCurva } from '../src/client/pages/terminales/red';

const ids = () => {
  let n = 0;
  return () => `n${++n}`;
};

describe('leerCapas', () => {
  it('lee «1-2-6-3» y variantes con flechas, comas o espacios', () => {
    expect(leerCapas('1-2-6-3')).toEqual([1, 2, 6, 3]);
    expect(leerCapas(' 1 → 2 > 3 ')).toEqual([1, 2, 3]);
    expect(leerCapas('2, 2')).toEqual([2, 2]);
  });
  it('rechaza más de 12 terminales, capas vacías, demasiadas capas o texto raro', () => {
    expect(leerCapas('6-6-1')).toBeNull();
    expect(leerCapas('1-0-2')).toBeNull();
    expect(leerCapas('1-1-1-1-1-1-1')).toBeNull();
    expect(leerCapas('uno-dos')).toBeNull();
    expect(leerCapas('')).toBeNull();
    expect(leerCapas('1.5-2')).toBeNull();
  });
});

describe('plantillas', () => {
  it('1-2-6-3 crea 12 huecos y une cada nodo con todos los de la capa siguiente (2+12+18 líneas)', () => {
    const { nodos, lineas } = redDePlantilla({ capas: [1, 2, 6, 3], lineas: null }, ids());
    expect(nodos).toHaveLength(12);
    expect(nodos.every((n) => n.sesionId === null && n.x === null && n.y === null)).toBe(true);
    expect(capasDe(nodos)).toEqual([1, 2, 6, 3]);
    expect(lineas).toHaveLength(32);
    expect(lineas.every((l) => !l.doble)).toBe(true);
    const capa = new Map(nodos.map((n) => [n.id, n.capa]));
    expect(lineas.every((l) => capa.get(l.a)! - capa.get(l.de)! === 1)).toBe(true);
  });
  it('guardar una red como plantilla y volver a crearla conserva capas y líneas, no las terminales', () => {
    const nodos = nodosDeCapas([1, 2, 1], ids());
    nodos[1]!.sesionId = 'sesion-1';
    const lineas: LineaRed[] = [
      { de: 'n1', a: 'n2', doble: true },
      { de: 'n3', a: 'n4', doble: false },
    ];
    const p = plantillaDeRed(nodos, lineas);
    expect(p.capas).toEqual([1, 2, 1]);
    expect(p.lineas).toEqual([
      { de: 0, a: 1, doble: true },
      { de: 2, a: 3, doble: false },
    ]);
    const otra = redDePlantilla(p, () => `x${Math.random().toString(36).slice(2, 8)}`);
    expect(otra.nodos.every((n) => n.sesionId === null)).toBe(true);
    expect(otra.lineas).toHaveLength(2);
    expect(otra.lineas[0]!.doble).toBe(true);
  });
  it('las plantillas fijas son válidas e incluyen la de la imagen', () => {
    expect(PLANTILLAS_RED_FIJAS.some((p) => p.capas.join('-') === '1-2-6-3')).toBe(true);
    for (const p of PLANTILLAS_RED_FIJAS) expect(leerCapas(p.capas.join('-'))).toEqual(p.capas);
  });
});

describe('líneas', () => {
  const L: LineaRed[] = [{ de: 'a', a: 'b', doble: false }];
  it('conectar añade una línea dirigida y no la repite', () => {
    expect(conectar(L, 'b', 'c')).toEqual([...L, { de: 'b', a: 'c', doble: false }]);
    expect(conectar(L, 'a', 'b')).toBe(L);
  });
  it('conectar en sentido contrario a una existente la vuelve de doble sentido', () => {
    expect(conectar(L, 'b', 'a')).toEqual([{ de: 'a', a: 'b', doble: true }]);
  });
  it('un nodo no se conecta consigo mismo', () => {
    expect(conectar(L, 'a', 'a')).toBe(L);
  });
  it('quitar, invertir y alternar el doble sentido encuentran la línea en cualquier orden', () => {
    expect(quitarLinea(L, 'b', 'a')).toEqual([]);
    expect(invertirLinea(L, 'a', 'b')).toEqual([{ de: 'b', a: 'a', doble: false }]);
    expect(alternarDoble(L, 'b', 'a')).toEqual([{ de: 'a', a: 'b', doble: true }]);
  });
  it('quitar un nodo borra sus líneas y cierra el hueco de la capa vacía', () => {
    const nodos = nodosDeCapas([1, 1, 1], ids());
    const r = quitarNodo(nodos, lineasCompletas(nodos), 'n2');
    expect(r.nodos.map((n) => [n.id, n.capa])).toEqual([
      ['n1', 0],
      ['n3', 1],
    ]);
    expect(r.lineas).toEqual([]);
  });
});

describe('normalizarRed (datos que llegan del navegador)', () => {
  const nodo = (id: string, capa: number, extra: Partial<NodoRed> = {}) => ({ id, capa, sesionId: null, x: null, y: null, ...extra });
  it('acepta una red correcta y compacta las capas', () => {
    const r = normalizarRed({ nodos: [nodo('a', 0), nodo('b', 3)], lineas: [{ de: 'a', a: 'b', doble: false }] });
    expect(r.nodos.map((n) => n.capa)).toEqual([0, 1]);
    expect(r.lineas).toHaveLength(1);
  });
  it('rechaza más de 12 nodos, ids repetidos o con caracteres raros y capas fuera de rango', () => {
    const muchos = Array.from({ length: MAX_NODOS_RED + 1 }, (_, i) => nodo(`n${i}`, 0));
    expect(() => normalizarRed({ nodos: muchos, lineas: [] })).toThrow();
    expect(() => normalizarRed({ nodos: [nodo('a', 0), nodo('a', 1)], lineas: [] })).toThrow();
    expect(() => normalizarRed({ nodos: [nodo('<script>', 0)], lineas: [] })).toThrow();
    expect(() => normalizarRed({ nodos: [nodo('a', -1)], lineas: [] })).toThrow();
    expect(() => normalizarRed({ nodos: [nodo('a', 1.5)], lineas: [] })).toThrow();
    expect(() => normalizarRed({ nodos: 'x', lineas: [] })).toThrow();
    expect(() => normalizarRed(null)).toThrow();
  });
  it('descarta líneas a nodos que no existen, repetidas o de un nodo a sí mismo, y junta las opuestas', () => {
    const r = normalizarRed({
      nodos: [nodo('a', 0), nodo('b', 1)],
      lineas: [
        { de: 'a', a: 'b', doble: false },
        { de: 'a', a: 'b', doble: false },
        { de: 'b', a: 'a', doble: false },
        { de: 'a', a: 'a', doble: false },
        { de: 'a', a: 'zz', doble: false },
      ],
    });
    expect(r.lineas).toEqual([{ de: 'a', a: 'b', doble: true }]);
  });
  it('una terminal solo puede estar en un nodo, y las que ya no existen se sueltan', () => {
    expect(() => normalizarRed({ nodos: [nodo('a', 0, { sesionId: 's1' }), nodo('b', 0, { sesionId: 's1' })], lineas: [] })).toThrow();
    const r = normalizarRed({ nodos: [nodo('a', 0, { sesionId: 's1' }), nodo('b', 0, { sesionId: 's2' })], lineas: [] }, new Set(['s2']));
    expect(r.nodos.map((n) => n.sesionId)).toEqual([null, 's2']);
  });
  it('la posición manual se recorta a 0..1 y solo vale si vienen las dos coordenadas', () => {
    const r = normalizarRed({ nodos: [nodo('a', 0, { x: 2, y: -1 }), nodo('b', 0, { x: 0.5, y: null }), nodo('c', 0, { x: Number.NaN, y: 0.2 })], lineas: [] });
    expect(r.nodos.map((n) => [n.x, n.y])).toEqual([
      [1, 0],
      [null, null],
      [null, null],
    ]);
  });
});

describe('colocación en el lienzo', () => {
  const lienzo = { ancho: 1000, alto: 700 };
  it('reparte las capas de izquierda a derecha y centra cada capa en vertical, sin solaparse ni salirse', () => {
    const nodos = nodosDeCapas([1, 2, 6, 3], ids());
    const cajas = colocar(nodos, lienzo);
    const c = (id: string) => cajas.get(id)!;
    expect(c('n1').x).toBeLessThan(c('n2').x);
    expect(c('n2').x).toBe(c('n3').x);
    expect(c('n3').x).toBeLessThan(c('n4').x);
    // la capa de 1 queda centrada entre las dos de la capa siguiente
    expect(c('n1').y + c('n1').h / 2).toBeCloseTo((c('n2').y + c('n3').y + c('n3').h) / 2, 0);
    const capa3 = ['n4', 'n5', 'n6', 'n7', 'n8', 'n9'].map(c);
    for (let i = 1; i < capa3.length; i++) expect(capa3[i]!.y).toBeGreaterThanOrEqual(capa3[i - 1]!.y + capa3[i - 1]!.h);
    for (const k of cajas.values()) {
      expect(k.x).toBeGreaterThanOrEqual(0);
      expect(k.y).toBeGreaterThanOrEqual(0);
      expect(k.x + k.w).toBeLessThanOrEqual(lienzo.ancho);
      expect(k.y + k.h).toBeLessThanOrEqual(lienzo.alto);
    }
  });
  it('un nodo arrastrado se queda donde se soltó, pero dentro del lienzo', () => {
    const nodos = nodosDeCapas([1, 1], ids());
    nodos[0]!.x = 0.5;
    nodos[0]!.y = 0.5;
    nodos[1]!.x = 1;
    nodos[1]!.y = 1;
    const cajas = colocar(nodos, lienzo);
    const a = cajas.get('n1')!;
    expect(a.x + a.w / 2).toBeCloseTo(500, 0);
    expect(a.y + a.h / 2).toBeCloseTo(350, 0);
    const b = cajas.get('n2')!;
    expect(b.x + b.w).toBeLessThanOrEqual(1000);
    expect(b.y + b.h).toBeLessThanOrEqual(700);
  });
  it('capaEnX da la columna más cercana al punto donde se suelta', () => {
    expect(capaEnX(10, lienzo, 4)).toBe(0);
    expect(capaEnX(990, lienzo, 4)).toBe(3);
    expect(capaEnX(500, lienzo, 1)).toBe(0);
  });
});

describe('curvas', () => {
  const a = { x: 0, y: 100, w: 100, h: 60 };
  const b = { x: 400, y: 300, w: 100, h: 60 };
  it('la línea sale del borde derecho del origen y llega al borde izquierdo del destino', () => {
    const c = curvaEntre(a, b);
    expect(puntoEnCurva(c, 0)).toEqual({ x: 100, y: 130 });
    expect(puntoEnCurva(c, 1)).toEqual({ x: 400, y: 330 });
  });
  it('si el destino queda a la izquierda, la línea sale por el otro lado', () => {
    const c = curvaEntre(b, a);
    expect(puntoEnCurva(c, 0)).toEqual({ x: 400, y: 330 });
    expect(puntoEnCurva(c, 1)).toEqual({ x: 100, y: 130 });
  });
  it('la distancia a la curva sirve para saber si se ha pulsado encima', () => {
    const c = curvaEntre(a, b);
    const medio = puntoEnCurva(c, 0.5);
    expect(distanciaACurva(c, medio.x, medio.y)).toBeLessThan(2);
    expect(distanciaACurva(c, medio.x, medio.y + 80)).toBeGreaterThan(30);
  });
  it('las hebras de una línea son siempre las mismas (no bailan al redibujar) y comparten extremos', () => {
    const c = curvaEntre(a, b);
    const h1 = hebrasDe(c, 'a>b', 6);
    expect(h1).toHaveLength(6);
    expect(hebrasDe(c, 'a>b', 6)).toEqual(h1);
    expect(hebrasDe(c, 'otra', 6)).not.toEqual(h1);
    for (const h of h1) {
      expect(puntoEnCurva(h, 0)).toEqual(puntoEnCurva(c, 0));
      expect(puntoEnCurva(h, 1)).toEqual(puntoEnCurva(c, 1));
    }
  });
});

describe('RedStore', () => {
  let db: DB;
  let store: RedStore;
  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new RedStore(db);
  });

  it('crea una red desde unas capas, la lista y la borra', () => {
    const red = store.crear({ nombre: '  Mi   equipo ', capas: [1, 2, 6, 3] });
    expect(red.nombre).toBe('Mi equipo');
    expect(red.nodos).toHaveLength(12);
    expect(red.lineas).toHaveLength(32);
    expect(store.listar().map((r) => r.id)).toEqual([red.id]);
    expect(store.borrar(red.id)).toBe(true);
    expect(store.listar()).toEqual([]);
  });
  it('guardar valida los datos y no deja la misma terminal en dos redes', () => {
    const a = store.crear({ capas: [1, 1] });
    const b = store.crear({ capas: [1] });
    const conSesion = (red: typeof a, sesionId: string) => ({ nodos: red.nodos.map((n, i) => (i === 0 ? { ...n, sesionId } : n)), lineas: red.lineas });
    const validas = new Set(['s1']);
    expect(store.guardar(a.id, conSesion(a, 's1'), validas)!.nodos[0]!.sesionId).toBe('s1');
    expect(() => store.guardar(b.id, conSesion(b, 's1'), validas)).toThrow(/ya está en la red/);
    expect(() => store.guardar(a.id, { nodos: 'x', lineas: [] }, validas)).toThrow();
    expect(store.guardar('no-existe', conSesion(a, 's1'), validas)).toBeNull();
  });
  it('al quitar una terminal, su nodo vuelve a ser un hueco', () => {
    const a = store.crear({ capas: [1] });
    store.guardar(a.id, { nodos: [{ ...a.nodos[0]!, sesionId: 's1' }], lineas: [] }, new Set(['s1']));
    store.soltarSesion('s1');
    expect(store.obtener(a.id)!.nodos[0]!.sesionId).toBeNull();
  });
  it('guarda una red como plantilla, la usa para crear otra y la borra; las fijas no se borran', () => {
    const a = store.crear({ capas: [1, 2] });
    store.guardar(a.id, { nodos: a.nodos, lineas: [{ de: a.nodos[0]!.id, a: a.nodos[1]!.id, doble: true }] }, new Set());
    const p = store.guardarPlantilla({ nombre: 'Pareja', redId: a.id })!;
    expect(store.plantillas().some((x) => x.id === p.id && !x.fija)).toBe(true);
    const b = store.crear({ plantillaId: p.id });
    expect(b.lineas).toEqual([{ de: b.nodos[0]!.id, a: b.nodos[1]!.id, doble: true }]);
    expect(store.borrarPlantilla(p.id)).toBe(true);
    expect(store.borrarPlantilla(PLANTILLAS_RED_FIJAS[0]!.id)).toBe(false);
    expect(() => store.crear({ plantillaId: 'no-existe' })).toThrow();
  });
  it('una red guardada con datos rotos no rompe la lista', () => {
    db.prepare("INSERT INTO terminal_redes (id, nombre, datos, created_at, updated_at) VALUES ('rota', 'Rota', '{no json', 'x', 'x')").run();
    expect(store.listar().find((r) => r.id === 'rota')!.nodos).toEqual([]);
  });
});

describe('rutas de las redes', () => {
  const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
  const montar = () => createApp(createContext(loadConfig({ databasePath: ':memory:', terminalesRaices: [], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 0 } })), { ai: null });

  it('crea una red desde una plantilla, la guarda con cambios, la convierte en plantilla y la borra', async () => {
    const app = montar();
    const inicio = (await (await app.request('/api/terminales/redes', { headers: H })).json()) as { redes: unknown[]; plantillas: { id: string }[] };
    expect(inicio.redes).toEqual([]);
    expect(inicio.plantillas.some((p) => p.id === 'fija-1-2-6-3')).toBe(true);

    const creada = await app.request('/api/terminales/redes', { method: 'POST', headers: H, body: JSON.stringify({ plantillaId: 'fija-1-2-1', nombre: 'Equipo web' }) });
    expect(creada.status).toBe(201);
    const red = (await creada.json()) as { id: string; nodos: NodoRed[]; lineas: LineaRed[] };
    expect(red.nodos).toHaveLength(4);

    const cambio = await app.request(`/api/terminales/redes/${red.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ nombre: 'Otro', nodos: red.nodos.slice(0, 2), lineas: [{ de: red.nodos[1]!.id, a: red.nodos[0]!.id, doble: false }] }) });
    expect(cambio.status).toBe(200);
    const guardada = (await cambio.json()) as { nombre: string; nodos: NodoRed[]; lineas: LineaRed[] };
    expect(guardada.nombre).toBe('Otro');
    expect(guardada.lineas).toEqual([{ de: red.nodos[1]!.id, a: red.nodos[0]!.id, doble: false }]);

    const plantilla = await app.request('/api/terminales/plantillas-red', { method: 'POST', headers: H, body: JSON.stringify({ redId: red.id, nombre: 'Al revés' }) });
    expect(plantilla.status).toBe(201);
    const { id: plantillaId } = (await plantilla.json()) as { id: string };
    expect((await app.request(`/api/terminales/plantillas-red/${plantillaId}`, { method: 'DELETE', headers: H })).status).toBe(204);
    expect((await app.request('/api/terminales/plantillas-red/fija-1-1', { method: 'DELETE', headers: H })).status).toBe(404);

    expect((await app.request(`/api/terminales/redes/${red.id}`, { method: 'DELETE', headers: H })).status).toBe(204);
    expect((await app.request(`/api/terminales/redes/${red.id}`, { method: 'DELETE', headers: H })).status).toBe(404);
  });

  it('rechaza con 400 una red mal formada o una plantilla que no existe, y con 404 una red que no existe', async () => {
    const app = montar();
    expect((await app.request('/api/terminales/redes', { method: 'POST', headers: H, body: JSON.stringify({ capas: [6, 6, 6] }) })).status).toBe(400);
    expect((await app.request('/api/terminales/redes', { method: 'POST', headers: H, body: JSON.stringify({ plantillaId: 'no-existe' }) })).status).toBe(400);
    const red = (await (await app.request('/api/terminales/redes', { method: 'POST', headers: H, body: JSON.stringify({ capas: [1, 1] }) })).json()) as { id: string };
    const malo = await app.request(`/api/terminales/redes/${red.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ nodos: [{ id: '../x', capa: 0 }], lineas: [] }) });
    expect(malo.status).toBe(400);
    expect((await app.request('/api/terminales/redes/no-existe', { method: 'PUT', headers: H, body: JSON.stringify({ nodos: [], lineas: [] }) })).status).toBe(404);
    expect((await app.request('/api/terminales/redes', { method: 'POST', body: JSON.stringify({ capas: [1] }), headers: { 'content-type': 'application/json', host: '127.0.0.1:4310' } })).status).toBe(403);
  });
});
