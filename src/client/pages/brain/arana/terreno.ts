// Terreno de la pantalla de la araña: una nebulosa irregular por proyecto o carpeta principal, pegadas y con algo de
// solape. Es un relieve (altura para cada x, z), así la araña pisa siempre algo. Lógica pura, sin dibujo.
// Todo sale de una semilla por nombre y la colocación es incremental: lo nuevo no mueve lo que ya estaba.

import { CatmullRomCurve3, Color, MathUtils, SRGBColorSpace, Vector3 } from 'three';
import { hash, seeded, type GraphNote } from '../graph';
import { colorOfKey, groupNotes, type Group } from '../world';

export interface Nota {
  path: string;
  titulo: string;
  palabras: number;
  zona: number;
  pos: Vector3;
  enlaces: Nota[];
  /** Enlaces propios y recibidos (importancia para las etiquetas). */
  grado: number;
}

export interface Zona {
  i: number;
  key: string;
  nombre: string;
  x: number;
  y: number;
  z: number;
  /** Radio medio y altura de la cúpula. */
  r: number;
  alto: number;
  semilla: number;
  color: Color;
  notas: Nota[];
  /** Radio según el ángulo (contorno irregular). */
  borde: Float32Array;
}

export type Disposicion = Record<string, { x: number; z: number; y: number }>;

const TAU = Math.PI * 2;
const FONDO = -1.3;
const CELDA = 0.42;

/** Azar repetible por coordenadas, 0…1. */
export const trama = (x: number, y = 0, z = 0): number => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
const suave = (t: number) => t * t * (3 - 2 * t);
export function ruido(x: number, y: number, z = 0): number {
  const X = Math.floor(x);
  const Y = Math.floor(y);
  const u = suave(x - X);
  const v = suave(y - Y);
  const a = trama(X, Y, z);
  const b = trama(X + 1, Y, z);
  const c = trama(X, Y + 1, z);
  return a + (b - a) * u + (c - a) * v + (a - b - c + trama(X + 1, Y + 1, z)) * u * v;
}
const rugoso = (x: number, z: number) => (ruido(x * 0.55, z * 0.55, 3) - 0.5) * 0.9 + (ruido(x * 1.5, z * 1.5, 7) - 0.5) * 0.22;

// a saltos, para que editar unas palabras no cambie la forma de la estructura
const radioDe = (g: Group) => Math.round((4.1 + 2.7 * Math.min(1, Math.sqrt(g.words / 32000))) * 5) / 5;
/** Por debajo de esta parte de la suma de radios, una posición guardada está encima de otra y no vale. */
const ENCIMA = 0.6;

function colocar(items: { key: string; r: number }[], prev: Disposicion, vivas: ReadonlySet<string>): Disposicion {
  const out: Disposicion = {};
  const puestas: { x: number; z: number; r: number }[] = [];
  const poner = (key: string, r: number, p: Disposicion[string]) => {
    out[key] = p;
    puestas.push({ x: p.x, z: p.z, r });
  };
  const nuevas: typeof items = [];
  // primero las que ya están en pantalla: si una carpeta antigua vuelve y su hueco está ocupado, se busca otro
  for (const it of [...items].sort((a, b) => Number(vivas.has(b.key)) - Number(vivas.has(a.key)))) {
    const p = prev[it.key];
    const libre = p && [p.x, p.y, p.z].every(Number.isFinite) && !puestas.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < (q.r + it.r) * ENCIMA);
    if (p && libre) poner(it.key, it.r, { x: p.x, z: p.z, y: p.y });
    else nuevas.push(it);
  }
  nuevas.sort((a, b) => b.r - a.r || a.key.localeCompare(b.key));
  for (const { key, r } of nuevas) {
    const s = hash(key) % 9973;
    const cx = puestas.reduce((t, p) => t + p.x, 0) / (puestas.length || 1);
    const cz = puestas.reduce((t, p) => t + p.z, 0) / (puestas.length || 1);
    let mejor = Infinity;
    let x = 0;
    let z = 0;
    for (const a of puestas)
      for (let k = 0; k < 40; k++) {
        const g = (k / 40) * TAU + s;
        const d = (a.r + r) * 0.83;
        const px = a.x + Math.cos(g) * d;
        const pz = a.z + Math.sin(g) * d;
        if (puestas.some((b) => Math.hypot(b.x - px, b.z - pz) < (b.r + r) * 0.82)) continue;
        const c = Math.hypot((px - cx) * 0.68, pz - cz) + trama(s, k) * 1.2;
        if (c < mejor) [mejor, x, z] = [c, px, pz];
      }
    const corto = (n: number) => Math.round(n * 100) / 100;
    poner(key, r, { x: corto(x), z: corto(z), y: corto((trama(s, 3) - 0.45) * 2.1) });
  }
  return out;
}

/** Cambia solo si hay que rehacer el mundo (notas nuevas, borradas o movidas), no al editar una nota. */
export const firmaDe = (notes: GraphNote[]): string =>
  groupNotes(notes)
    .map((g) => `${g.key}:${g.notes.map((n) => n.path).sort().join('|')}`)
    .join('\n');

export class Terreno {
  readonly zonas: Zona[];
  readonly notas: Nota[] = [];
  private readonly porRuta = new Map<string, Nota>();

  /** `anterior`: el terreno en pantalla; sus estructuras y notas conservan el sitio. */
  constructor(notes: GraphNote[], prev: Disposicion = {}, anterior?: Terreno) {
    const grupos = groupNotes(notes);
    const sitio = colocar(grupos.map((g) => ({ key: g.key, r: radioDe(g) })), { ...prev, ...anterior?.disposicion() }, new Set(anterior?.zonas.map((z) => z.key)));
    this.zonas = grupos.map((g, i) => {
      const semilla = hash(g.key) % 9973;
      const r = radioDe(g);
      const [cr, cg, cb] = colorOfKey(g.key);
      const borde = Float32Array.from({ length: 257 }, (_, k) => {
        const a = (k / 256) * TAU;
        return r * (0.82 + 0.4 * ruido(Math.cos(a) * 1.8 + semilla, Math.sin(a) * 1.8 + 4.2));
      });
      return { i, key: g.key, nombre: g.name, ...sitio[g.key]!, r, alto: r * 0.52, semilla, color: new Color().setRGB(cr / 255, cg / 255, cb / 255, SRGBColorSpace), notas: [], borde };
    });
    grupos.forEach((g, i) => this.ponerNotas(this.zonas[i]!, g, anterior));
    this.actualizarDatos(notes);
  }

  private ponerNotas(zona: Zona, g: Group, anterior?: Terreno): void {
    const rutas = g.notes.map((n) => n.path).sort();
    const sitios = new Map<string, { x: number; z: number }>();
    for (const path of rutas) {
      const p = anterior?.nota(path);
      if (p && anterior!.zonas[p.zona]!.key === zona.key && this.zonaEn(p.pos.x, p.pos.z) === zona.i) sitios.set(path, { x: p.pos.x, z: p.pos.z });
    }
    for (const path of rutas) {
      if (sitios.has(path)) continue;
      // cada nota sale de su propia semilla: el hueco más despejado de los que caen donde su estructura asoma
      const r = seeded(hash(path));
      let sitio: Vector3 | null = null;
      let mejor = -1;
      for (let t = 0; t < 24; t++) {
        const c = this.superficie(zona, r() * TAU, 0.12 + 0.76 * Math.sqrt(r()));
        const hueco = this.zonaEn(c.x, c.z) === zona.i ? Math.min(99, ...[...sitios.values()].map((o) => Math.hypot(o.x - c.x, o.z - c.z))) : -0.5;
        if (hueco > mejor) [mejor, sitio] = [hueco, c];
      }
      sitios.set(path, { x: sitio!.x, z: sitio!.z });
    }
    const datos = new Map(g.notes.map((n) => [n.path, n]));
    for (const path of rutas) {
      const { x, z } = sitios.get(path)!;
      const n = datos.get(path)!;
      const nota: Nota = { path, titulo: n.title, palabras: n.words, zona: zona.i, pos: new Vector3(x, this.suelo(x, z) + 0.07, z), enlaces: [], grado: 0 };
      this.notas.push(nota);
      zona.notas.push(nota);
      this.porRuta.set(path, nota);
    }
  }

  /** Títulos, palabras y enlaces al día sin mover nada. */
  actualizarDatos(notes: GraphNote[]): void {
    for (const n of this.notas) n.grado = 0;
    for (const n of notes) {
      const nota = this.porRuta.get(n.path);
      if (!nota) continue;
      nota.titulo = n.title;
      nota.palabras = n.words;
      nota.enlaces = n.links.map((l) => this.porRuta.get(l)).filter((l): l is Nota => l !== undefined && l !== nota);
      nota.grado += nota.enlaces.length;
      for (const l of nota.enlaces) l.grado++;
    }
  }

  /** La nota más cercana a un punto (si la suya se ha borrado). */
  cercana(p: Vector3): Nota {
    return this.notas.reduce((a, b) => (Math.hypot(b.pos.x - p.x, b.pos.z - p.z) < Math.hypot(a.pos.x - p.x, a.pos.z - p.z) ? b : a));
  }

  nota(path: string): Nota | undefined {
    return this.porRuta.get(path);
  }

  disposicion(): Disposicion {
    return Object.fromEntries(this.zonas.map((z) => [z.key, { x: z.x, z: z.z, y: z.y }]));
  }

  radio(b: Zona, a: number): number {
    const t = MathUtils.euclideanModulo(a / TAU, 1) * 256;
    const k = Math.min(255, Math.floor(t));
    return b.borde[k]! + (b.borde[k + 1]! - b.borde[k]!) * (t - k);
  }

  /** Altura de la cúpula de una zona (sin rugosidad); -9 fuera de ella. */
  altura(b: Zona, x: number, z: number): number {
    const dx = x - b.x;
    const dz = z - b.z;
    const d = Math.hypot(dx, dz);
    if (d > b.r * 1.24) return -9;
    const f = d / this.radio(b, Math.atan2(dz, dx));
    return f >= 1 ? -9 : b.y + b.alto * Math.sqrt(1 - f * f);
  }

  suelo(x: number, z: number): number {
    let h = -9;
    for (const b of this.zonas) h = Math.max(h, this.altura(b, x, z));
    return h < -8 ? FONDO : h + rugoso(x, z);
  }

  /** Zona que queda encima en ese punto, o -1. */
  zonaEn(x: number, z: number): number {
    let h = -8;
    let k = -1;
    for (const b of this.zonas) {
      const c = this.altura(b, x, z);
      if (c > h) [h, k] = [c, b.i];
    }
    return k;
  }

  /** Punto de la superficie de una zona: `a` = ángulo, `f` = 0 centro … 1 borde. */
  superficie(b: Zona, a: number, f: number): Vector3 {
    const d = this.radio(b, a) * f;
    const x = b.x + Math.cos(a) * d;
    const z = b.z + Math.sin(a) * d;
    return new Vector3(x, b.y + b.alto * Math.sqrt(Math.max(0, 1 - f * f)) + rugoso(x, z), z);
  }

  /** Nodo donde se puede pisar, el más cercano: una rejilla irregular que siempre es la misma. */
  apoyo(x: number, z: number): Vector3 {
    let m = Infinity;
    let bx = x;
    let bz = z;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const X = Math.floor(x / CELDA) + i;
        const Z = Math.floor(z / CELDA) + j;
        const px = (X + trama(X, Z)) * CELDA;
        const pz = (Z + trama(Z, X, 5)) * CELDA;
        const d = (px - x) ** 2 + (pz - z) ** 2;
        if (d < m) [m, bx, bz] = [d, px, pz];
      }
    return new Vector3(bx, this.suelo(bx, bz) + 0.03, bz);
  }

  /** Camino de estructura en estructura, cruzando por donde se tocan. */
  camino(desde: Vector3, hasta: Vector3): CatmullRomCurve3 {
    const pts = [new Vector3(desde.x, 0, desde.z)];
    const ruta = this.ruta(this.zonaEn(desde.x, desde.z), this.zonaEn(hasta.x, hasta.z));
    for (let i = 1; i < ruta.length; i++) {
      const p = this.zonas[ruta[i - 1]!]!;
      const q = this.zonas[ruta[i]!]!;
      const t = p.r / (p.r + q.r);
      pts.push(new Vector3(p.x + (q.x - p.x) * t, 0, p.z + (q.z - p.z) * t));
    }
    const fin = new Vector3(hasta.x, 0, hasta.z);
    if (pts.length > 1 && pts.at(-1)!.distanceTo(fin) < 0.8) pts.pop();
    if (pts.length === 1) {
      // dentro de la misma zona: una curva ligera en vez de una recta
      const a = pts[0]!;
      const m = a.clone().lerp(fin, 0.5);
      m.x += (fin.z - a.z) * 0.08;
      m.z -= (fin.x - a.x) * 0.08;
      pts.push(m);
    }
    pts.push(fin);
    return new CatmullRomCurve3(pts, false, 'centripetal');
  }

  /** Zonas por las que pasar (Dijkstra sobre las que se tocan); vacío si no hay camino o es la misma. */
  private ruta(a: number, b: number): number[] {
    if (a < 0 || b < 0 || a === b) return [];
    const dist = this.zonas.map(() => Infinity);
    const previa = this.zonas.map(() => -1);
    const hechas = new Set<number>();
    dist[a] = 0;
    for (;;) {
      let k = -1;
      dist.forEach((d, i) => {
        if (!hechas.has(i) && d < Infinity && (k < 0 || d < dist[k]!)) k = i;
      });
      if (k < 0 || k === b) break;
      hechas.add(k);
      const p = this.zonas[k]!;
      for (const q of this.zonas) {
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        if (d < (q.r + p.r) * 0.98 && dist[k]! + d < dist[q.i]!) {
          dist[q.i] = dist[k]! + d;
          previa[q.i] = k;
        }
      }
    }
    if (dist[b] === Infinity) return [];
    const ruta = [b];
    while (previa[ruta[0]!]! >= 0) ruta.unshift(previa[ruta[0]!]!);
    return ruta;
  }
}
