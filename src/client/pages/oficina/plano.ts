// Geometría de la planta de la oficina (fase 6, parte 3). Todo en «casillas» del suelo:
// x crece hacia abajo-derecha, y hacia abajo-izquierda, z hacia arriba. Sin React: se puede probar.
// La parte 4 (movimiento) reutiliza `iso`, `ordenar`, las salas y los sitios para trazar caminos.

import type { OfficeWorker, RoomId } from '@shared/oficina';

/** Píxeles (del viewBox) que mide una casilla. */
export const U = 26;

export interface Pt {
  x: number;
  y: number;
}

/** Proyección isométrica 2:1 de un punto del suelo (o a una altura z) a la pantalla. */
export function iso(x: number, y: number, z = 0, u = U): Pt {
  return { x: (x - y) * u, y: ((x + y) * u) / 2 - z * u };
}

/** Lista de puntos para <polygon>/<polyline>. */
export function poly(...p: Pt[]): string {
  return p.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  d: number;
}

export type Lado = 'norte' | 'sur' | 'este' | 'oeste';

/** Hueco de puerta en un muro: tramo (en casillas absolutas) a lo largo de ese lado. */
export interface Puerta {
  lado: Lado;
  desde: number;
  hasta: number;
}

export interface Room extends Rect {
  id: RoomId;
  nombre: string;
  /** Terraza sin cristal (fumadores): barandilla en vez de muros. */
  abierta?: boolean;
  puertas: Puerta[];
}

export const FLOOR: Rect = { x: 0, y: 0, w: 20, d: 14 };
/** Altura de los muros de cristal del fondo y de los bajos de delante (para ver el interior). */
export const MURO_ALTO = 1.75;
export const MURO_BAJO = 0.42;

export const ROOMS: Room[] = [
  { id: 'control', nombre: 'Centro de control', x: 0, y: 0, w: 5, d: 4.5, puertas: [{ lado: 'sur', desde: 2, hasta: 3.1 }] },
  { id: 'reuniones', nombre: 'Sala de reuniones', x: 6, y: 0, w: 7, d: 4.5, puertas: [{ lado: 'sur', desde: 9, hasta: 10.1 }] },
  { id: 'archivador', nombre: 'Archivador', x: 14, y: 0, w: 6, d: 4.5, puertas: [{ lado: 'sur', desde: 16.4, hasta: 17.5 }] },
  {
    id: 'principal',
    nombre: 'Sala principal',
    x: 0,
    y: 6,
    w: 12,
    d: 8,
    puertas: [
      { lado: 'norte', desde: 3.4, hasta: 4.5 },
      { lado: 'este', desde: 9.2, hasta: 10.4 },
    ],
  },
  { id: 'ordenador', nombre: 'Ordenador potente', x: 13, y: 6, w: 7, d: 3.5, puertas: [{ lado: 'oeste', desde: 7.3, hasta: 8.4 }] },
  { id: 'fumadores', nombre: 'Fumadores', x: 13, y: 10.5, w: 7, d: 3.5, abierta: true, puertas: [{ lado: 'oeste', desde: 11.5, hasta: 12.7 }] },
];

export function room(id: RoomId): Room {
  return ROOMS.find((r) => r.id === id)!;
}

export type MuebleTipo =
  | 'mesa'
  | 'mesaJefe'
  | 'puesto'
  | 'silla'
  | 'mesaReunion'
  | 'consola'
  | 'archivador'
  | 'cajas'
  | 'rack'
  | 'planta'
  | 'banco'
  | 'cenicero'
  | 'mesaAlta'
  | 'maquina'
  | 'impresora'
  | 'valla'
  | 'cono';

export interface Mueble extends Rect {
  id: string;
  tipo: MuebleTipo;
  h: number;
}

/** Pantalla colgada en un muro del fondo (las únicas que se ven de frente y brillan). */
export interface Pantalla {
  sala: RoomId;
  lado: 'norte' | 'oeste';
  desde: number;
  hasta: number;
  z0: number;
  z1: number;
  tipo: 'graficas' | 'mapa' | 'kanban' | 'codigo';
}

/** Sitio donde puede estar una personita. `silla`: el sitio trae su propia silla. */
export interface Sitio {
  x: number;
  y: number;
  pose: 'pie' | 'sentado';
  silla?: boolean;
}

const m = (id: string, tipo: MuebleTipo, x: number, y: number, w: number, d: number, h: number): Mueble => ({ id, tipo, x, y, w, d, h });
const sentado = (x: number, y: number, silla = true): Sitio => ({ x, y, pose: 'sentado', silla });
const dePie = (x: number, y: number): Sitio => ({ x, y, pose: 'pie' });

const MESA_D = 1;
const MESA_H = 0.6;
/** Columnas de las sillas de la sala de reuniones (4 a cada lado de la mesa). */
const SILLAS_X = [7.85, 8.95, 10.05, 11.15] as const;

export const MUEBLES: Record<RoomId, Mueble[]> = {
  control: [m('consola', 'consola', 1, 2.2, 3, 0.8, 0.62), m('planta-control', 'planta', 4.3, 3.8, 0.4, 0.4, 0.35)],
  reuniones: [m('mesa-reunion', 'mesaReunion', 7.3, 1.7, 4.4, 1.3, MESA_H), m('planta-reuniones', 'planta', 12.3, 0.4, 0.4, 0.4, 0.35)],
  archivador: [
    ...[0, 1, 2, 3].map((i) => m(`archivador-${i}`, 'archivador', 14.4 + i * 1.15, 0.3, 1.05, 0.7, 1.25)),
    m('cajas-1', 'cajas', 14.5, 3.2, 1, 0.9, 0.45),
    m('cajas-2', 'cajas', 19, 0.5, 0.75, 0.75, 0.5),
  ],
  principal: [
    m('mesa-buscador', 'mesa', 1, 7.6, 2.2, MESA_D, MESA_H),
    m('mesa-clientes', 'mesa', 4.6, 7.6, 2.2, MESA_D, MESA_H),
    m('mesa-viabilidad', 'mesa', 8.2, 7.6, 2.2, MESA_D, MESA_H),
    m('mesa-critico', 'mesa', 1.6, 10.9, 2.2, MESA_D, MESA_H),
    m('mesa-coordinador', 'mesaJefe', 6.2, 10.9, 2.8, MESA_D, MESA_H),
    m('impresora', 'impresora', 10.4, 12.6, 1, 0.8, 0.7),
    m('planta-principal-1', 'planta', 0.5, 13.2, 0.4, 0.4, 0.35),
    m('planta-principal-2', 'planta', 11.2, 6.5, 0.4, 0.4, 0.35),
  ],
  ordenador: [
    ...[0, 1, 2].map((i) => m(`rack-${i}`, 'rack', 16.7 + i * 1.1, 6.3, 0.9, 0.8, 1.7)),
    m('puesto', 'puesto', 14, 7.9, 2.8, MESA_D, MESA_H),
  ],
  fumadores: [
    m('banco', 'banco', 14, 10.8, 2.6, 0.6, 0.3),
    m('maquina', 'maquina', 18.7, 10.8, 0.9, 0.7, 1.65),
    m('mesa-alta', 'mesaAlta', 17.6, 12, 0.7, 0.7, 0.8),
    m('cenicero', 'cenicero', 16.2, 12.3, 0.3, 0.3, 0.6),
    m('planta-terraza-1', 'planta', 19.3, 13.3, 0.4, 0.4, 0.35),
    m('planta-terraza-2', 'planta', 13.4, 13.4, 0.4, 0.4, 0.35),
  ],
};

/** Adornos del pasillo (fuera de las salas). */
export const PASILLO: Mueble[] = [m('planta-pasillo-1', 'planta', 19.3, 5, 0.4, 0.4, 0.35), m('planta-pasillo-2', 'planta', 12.3, 13.3, 0.4, 0.4, 0.35)];

export const PANTALLAS: Pantalla[] = [
  { sala: 'control', lado: 'norte', desde: 0.5, hasta: 4.5, z0: 0.62, z1: 1.58, tipo: 'mapa' },
  { sala: 'control', lado: 'oeste', desde: 1, hasta: 3.6, z0: 0.67, z1: 1.52, tipo: 'graficas' },
  { sala: 'reuniones', lado: 'norte', desde: 8.2, hasta: 10.8, z0: 0.67, z1: 1.54, tipo: 'graficas' },
  { sala: 'principal', lado: 'norte', desde: 7.2, hasta: 10.6, z0: 0.67, z1: 1.54, tipo: 'kanban' },
  { sala: 'principal', lado: 'oeste', desde: 8.6, hasta: 11.4, z0: 0.72, z1: 1.52, tipo: 'graficas' },
  { sala: 'ordenador', lado: 'norte', desde: 13.5, hasta: 16.2, z0: 0.62, z1: 1.58, tipo: 'codigo' },
];

/** Sitios de cada sala, por orden de ocupación. */
export const SITIOS: Record<RoomId, Sitio[]> = {
  control: [sentado(1.8, 1.7), sentado(3.2, 1.7)],
  // Primero el lado del fondo (se les ve la cara), del centro hacia fuera; luego el lado de delante.
  reuniones: [
    ...[1, 2, 0, 3].map((i) => sentado(SILLAS_X[i]!, 1.2)),
    ...[1, 2, 0, 3].map((i) => sentado(SILLAS_X[i]!, 3.5)),
  ],
  archivador: [dePie(15.9, 1.6), dePie(17.3, 1.7), dePie(18.2, 2.5)],
  // Una mesa por persona, en el mismo orden que MUEBLES.principal (ver PUESTO_FIJO).
  principal: [sentado(1.75, 7.1), sentado(5.35, 7.1), sentado(8.95, 7.1), sentado(2.35, 10.4), sentado(7.6, 10.4)],
  ordenador: [sentado(15.4, 7.4), dePie(18, 8.6)],
  fumadores: [
    dePie(15.4, 12.4),
    dePie(17.1, 12.9),
    sentado(14.7, 11.1, false),
    dePie(18.8, 12.5),
    dePie(14.3, 12.9),
    sentado(15.9, 11.1, false),
    dePie(16.5, 13.3),
    dePie(19, 11.9),
  ],
};

/** Mesa propia de cada trabajador fijo en la sala principal (índice en SITIOS.principal). */
export const PUESTO_FIJO: Record<string, number> = { buscador: 0, clientes: 1, viabilidad: 2, critico: 3, coordinador: 4 };

/** Mesas extra para los agentes dinámicos: mismo mueble `mesa`, en los huecos libres de la sala principal. */
export const MAX_MESAS_EXTRA = 3;
const MESAS_EXTRA_X = [1.4, 4, 6.6] as const;
const MESAS_EXTRA_Y = 13;

export function mesasExtra(n: number): Mueble[] {
  return MESAS_EXTRA_X.slice(0, Math.max(0, n)).map((x, i) => m(`mesa-extra-${i}`, 'mesa', x, MESAS_EXTRA_Y, 2.2, MESA_D, MESA_H));
}

/** Sitio (sentado, con silla) de la mesa extra `i`. */
export function sitioMesaExtra(i: number): Sitio {
  return sentado(MESAS_EXTRA_X[i]! + 0.75, MESAS_EXTRA_Y - 0.5);
}

/** Sillas de las mesas extra (como `sillas`, pero para las que hay en uso). */
export function sillasExtra(n: number): Mueble[] {
  return Array.from({ length: Math.min(MAX_MESAS_EXTRA, Math.max(0, n)) }, (_, i) => {
    const s = sitioMesaExtra(i);
    return m(`silla-extra-${i}`, 'silla', s.x - 0.3, s.y - 0.3, 0.6, 0.6, 0.26);
  });
}

/** Cuántas mesas extra hacen falta para estas personitas (agentes dinámicos en la sala principal). */
export function mesasExtraNecesarias(workers: OfficeWorker[]): number {
  return Math.min(MAX_MESAS_EXTRA, workers.filter((w) => w.tipo === 'dinamico' && w.sala === 'principal').length);
}

/** Sillas que hay que dibujar (estén ocupadas o no). */
export function sillas(sala: RoomId): Mueble[] {
  return SITIOS[sala].filter((s) => s.silla).map((s, i) => m(`silla-${sala}-${i}`, 'silla', s.x - 0.3, s.y - 0.3, 0.6, 0.6, 0.26));
}

/** Hueco que ocupa una persona a efectos de orden de dibujo. Sentada: una tira justo delante de su asiento. */
export function huella(s: Pick<Sitio, 'x' | 'y' | 'pose'>): Rect {
  return s.pose === 'sentado' ? { x: s.x - 0.25, y: s.y + 0.3, w: 0.5, d: 0.04 } : { x: s.x - 0.2, y: s.y - 0.2, w: 0.4, d: 0.4 };
}

const EPS = 1e-6;

/** ¿`a` queda entero detrás de `b` (más lejos de la cámara)? */
export function detras(a: Rect, b: Rect): boolean {
  return a.x + a.w <= b.x + EPS || a.y + a.d <= b.y + EPS;
}

export function solapan(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.d - EPS && b.y < a.y + a.d - EPS;
}

export function dentro(inner: Rect, outer: Rect): boolean {
  return inner.x >= outer.x - EPS && inner.y >= outer.y - EPS && inner.x + inner.w <= outer.x + outer.w + EPS && inner.y + inner.d <= outer.y + outer.d + EPS;
}

/** Ordena de atrás hacia delante (el algoritmo del pintor) cosas que no se solapan en el suelo. */
export function ordenar<T extends { r: Rect }>(items: T[]): T[] {
  const rest = [...items];
  const out: T[] = [];
  while (rest.length) {
    let i = rest.findIndex((c) => !rest.some((o) => o !== c && detras(o.r, c.r) && !detras(c.r, o.r)));
    if (i < 0) {
      // Ciclo (no debería pasar con muebles rectos): el que tenga el centro más lejos.
      const fondo = (r: Rect) => r.x + r.w / 2 + r.y + r.d / 2;
      i = rest.reduce((best, c, j) => (fondo(c.r) < fondo(rest[best]!.r) ? j : best), 0);
    }
    out.push(...rest.splice(i, 1));
  }
  return out;
}

export interface Colocado {
  worker: OfficeWorker;
  x: number;
  y: number;
  pose: Sitio['pose'];
}

/** Sitio de sobra cuando una sala se llena: en fila junto al muro de delante. */
function sitioExtra(sala: RoomId, n: number): Sitio {
  const r = room(sala);
  const porFila = Math.max(1, Math.floor((r.w - 0.8) / 0.6));
  return dePie(r.x + 0.5 + (n % porFila) * 0.6, r.y + r.d - 0.45 - Math.floor(n / porFila) * 0.55);
}

/**
 * Decide en qué sitio de su sala va cada personita. En la sala principal cada fijo va a su mesa;
 * en el resto se ocupan los sitios por orden (el primero que llega, el mejor sitio).
 */
export function colocar(workers: OfficeWorker[]): Colocado[] {
  const ocupados = new Map<RoomId, Set<number>>();
  const elegido = new Map<string, number>();
  const taken = (sala: RoomId) => ocupados.get(sala) ?? ocupados.set(sala, new Set()).get(sala)!;
  // Los dinámicos de la sala principal se sientan en las mesas extra mientras las haya.
  const extra = new Map<string, Sitio>();
  for (const w of workers) {
    if (w.tipo === 'dinamico' && w.sala === 'principal' && extra.size < MAX_MESAS_EXTRA) extra.set(w.id, sitioMesaExtra(extra.size));
  }

  for (const w of workers) {
    const fijo = w.sala === 'principal' ? PUESTO_FIJO[w.id] : undefined;
    if (fijo !== undefined && !taken(w.sala).has(fijo)) {
      taken(w.sala).add(fijo);
      elegido.set(w.id, fijo);
    }
  }
  for (const w of workers) {
    if (elegido.has(w.id) || extra.has(w.id)) continue;
    let i = 0;
    while (taken(w.sala).has(i)) i++;
    taken(w.sala).add(i);
    elegido.set(w.id, i);
  }
  return workers.map((worker) => {
    const e = extra.get(worker.id);
    if (e) return { worker, x: e.x, y: e.y, pose: e.pose };
    const i = elegido.get(worker.id)!;
    const sitios = SITIOS[worker.sala];
    const s = sitios[i] ?? sitioExtra(worker.sala, i - sitios.length);
    return { worker, x: s.x, y: s.y, pose: s.pose };
  });
}
