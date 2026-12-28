// Guardado de las redes de terminales y sus plantillas en SQLite (migración 7). Una red es su nombre,
// los nodos (capa, terminal que lo ocupa, posición) y las líneas; nada de salida ni secretos.
// Todo lo que llega del navegador pasa por normalizarRed.

import { randomUUID } from 'node:crypto';
import type { DB } from '../db/db';
import {
  MAX_PLANTILLAS_RED,
  MAX_REDES,
  PLANTILLAS_RED_FIJAS,
  RedNoValida,
  capasValidas,
  limpiarNombreRed,
  normalizarRed,
  plantillaDeRed,
  redDePlantilla,
  type FormaRed,
  type LineaPlantilla,
  type PlantillaRed,
  type RedTerminales,
} from '@shared/redes';

interface FilaRed {
  id: string;
  nombre: string;
  datos: string;
  created_at: string;
  updated_at: string;
}

interface FilaPlantilla {
  id: string;
  nombre: string;
  datos: string;
}

function aRed(f: FilaRed): RedTerminales {
  let datos: Pick<RedTerminales, 'nodos' | 'lineas'> = { nodos: [], lineas: [] };
  try {
    datos = normalizarRed(JSON.parse(f.datos));
  } catch {
    /* datos rotos: la red sale vacía en vez de romper la lista */
  }
  return { id: f.id, nombre: f.nombre, ...datos, createdAt: f.created_at, updatedAt: f.updated_at };
}

function aForma(crudo: unknown): FormaRed | null {
  const e = crudo as { capas?: unknown; lineas?: unknown } | null;
  if (!e || !capasValidas(e.capas)) return null;
  const total = e.capas.reduce((a, b) => a + b, 0);
  if (e.lineas === null || e.lineas === undefined) return { capas: e.capas, lineas: null };
  if (!Array.isArray(e.lineas)) return null;
  const lineas: LineaPlantilla[] = [];
  for (const l of e.lineas as Record<string, unknown>[]) {
    if (!l || !Number.isInteger(l.de) || !Number.isInteger(l.a)) return null;
    const de = l.de as number;
    const a = l.a as number;
    if (de < 0 || a < 0 || de >= total || a >= total) return null;
    lineas.push({ de, a, doble: l.doble === true });
  }
  return { capas: e.capas, lineas };
}

export interface NuevaRed {
  nombre?: unknown;
  /** Terminales por capa, o el id de una plantilla (fija o guardada). */
  capas?: unknown;
  plantillaId?: unknown;
}

export class RedStore {
  constructor(private readonly db: DB, private readonly ahora: () => string = () => new Date().toISOString()) {}

  listar(): RedTerminales[] {
    return (this.db.prepare('SELECT * FROM terminal_redes ORDER BY created_at, id').all() as unknown as FilaRed[]).map(aRed);
  }

  obtener(id: string): RedTerminales | null {
    const f = this.db.prepare('SELECT * FROM terminal_redes WHERE id = ?').get(id) as unknown as FilaRed | undefined;
    return f ? aRed(f) : null;
  }

  plantillas(): PlantillaRed[] {
    const guardadas = (this.db.prepare('SELECT id, nombre, datos FROM terminal_plantillas_red ORDER BY created_at, id').all() as unknown as FilaPlantilla[]).flatMap((f) => {
      try {
        const forma = aForma(JSON.parse(f.datos));
        return forma ? [{ id: f.id, nombre: f.nombre, ...forma, fija: false }] : [];
      } catch {
        return [];
      }
    });
    return [...PLANTILLAS_RED_FIJAS, ...guardadas];
  }

  crear(n: NuevaRed): RedTerminales {
    if (this.listar().length >= MAX_REDES) throw new RedNoValida(`Ya hay ${MAX_REDES} redes guardadas: borra alguna antes.`);
    let forma: FormaRed | null;
    if (typeof n.plantillaId === 'string') forma = this.plantillas().find((p) => p.id === n.plantillaId) ?? null;
    else forma = capasValidas(n.capas) ? { capas: n.capas, lineas: null } : null;
    if (!forma) throw new RedNoValida('Plantilla o capas no válidas');
    const { nodos, lineas } = redDePlantilla(forma, () => randomUUID());
    const id = randomUUID();
    const t = this.ahora();
    this.db
      .prepare('INSERT INTO terminal_redes (id, nombre, datos, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, limpiarNombreRed(n.nombre, `Red ${forma.capas.join('-')}`), JSON.stringify({ nodos, lineas }), t, t);
    return this.obtener(id)!;
  }

  /**
   * Guarda nodos, líneas y (si viene) el nombre. Lanza RedNoValida si los datos no valen o si una terminal
   * ya está en otra red. `sesiones` = terminales que existen ahora (las demás se sueltan del nodo).
   */
  guardar(id: string, entrada: unknown, sesiones: ReadonlySet<string>): RedTerminales | null {
    const actual = this.obtener(id);
    if (!actual) return null;
    const { nodos, lineas } = normalizarRed(entrada, sesiones);
    const mias = new Set(nodos.flatMap((n) => (n.sesionId ? [n.sesionId] : [])));
    for (const otra of this.listar()) {
      if (otra.id === id) continue;
      if (otra.nodos.some((n) => n.sesionId && mias.has(n.sesionId))) throw new RedNoValida(`Esa terminal ya está en la red «${otra.nombre}»`);
    }
    const nombre = limpiarNombreRed((entrada as { nombre?: unknown }).nombre, actual.nombre);
    this.db.prepare('UPDATE terminal_redes SET nombre = ?, datos = ?, updated_at = ? WHERE id = ?').run(nombre, JSON.stringify({ nodos, lineas }), this.ahora(), id);
    return this.obtener(id);
  }

  /** Una terminal se ha quitado de la lista: su nodo vuelve a ser un hueco. */
  soltarSesion(sesionId: string): void {
    for (const red of this.listar()) {
      if (!red.nodos.some((n) => n.sesionId === sesionId)) continue;
      const nodos = red.nodos.map((n) => (n.sesionId === sesionId ? { ...n, sesionId: null } : n));
      this.db.prepare('UPDATE terminal_redes SET datos = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ nodos, lineas: red.lineas }), this.ahora(), red.id);
    }
  }

  borrar(id: string): boolean {
    return this.db.prepare('DELETE FROM terminal_redes WHERE id = ?').run(id).changes > 0;
  }

  guardarPlantilla(n: { nombre?: unknown; redId: string }): PlantillaRed | null {
    const red = this.obtener(n.redId);
    if (!red) return null;
    if (red.nodos.length === 0) throw new RedNoValida('La red está vacía');
    if (this.plantillas().length - PLANTILLAS_RED_FIJAS.length >= MAX_PLANTILLAS_RED) throw new RedNoValida(`Ya hay ${MAX_PLANTILLAS_RED} plantillas guardadas: borra alguna antes.`);
    const forma = plantillaDeRed(red.nodos, red.lineas);
    const id = randomUUID();
    const nombre = limpiarNombreRed(n.nombre, forma.capas.join('-'));
    this.db.prepare('INSERT INTO terminal_plantillas_red (id, nombre, datos, created_at) VALUES (?, ?, ?, ?)').run(id, nombre, JSON.stringify(forma), this.ahora());
    return { id, nombre, ...forma, fija: false };
  }

  borrarPlantilla(id: string): boolean {
    return this.db.prepare('DELETE FROM terminal_plantillas_red WHERE id = ?').run(id).changes > 0;
  }
}
