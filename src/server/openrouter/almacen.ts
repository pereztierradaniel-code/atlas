// Almacén de OpenRouter: estadísticas por modelo (or_modelos_stats), cambios de modelo (or_cambios) y kv.
// AlmacenMemoria sirve para pruebas y scripts; el servidor usa AlmacenSqlite (tablas de la migración 15+).

import type { DB } from '../db/db';

export interface StatsModelo {
  modelo: string;
  exitos: number;
  fallos: number;
  /** Veces que el modelo (o la cuenta) respondió con cuota agotada. */
  cuotas: number;
  /** Suma de latencias de las llamadas con éxito, en ms. */
  latenciaTotalMs: number;
}

export interface CambioModelo {
  ts: number;
  de: string;
  /** Modelo al que se pasa; null si no queda ninguno disponible. */
  a: string | null;
  motivo: string;
}

export interface AlmacenOpenRouter {
  leerStats(): StatsModelo[];
  guardarStats(s: StatsModelo): void;
  registrarCambio(c: CambioModelo): void;
  cambios(): CambioModelo[];
  kvGet(clave: string): string | undefined;
  kvSet(clave: string, valor: string): void;
}

export function statsVacias(modelo: string): StatsModelo {
  return { modelo, exitos: 0, fallos: 0, cuotas: 0, latenciaTotalMs: 0 };
}

export class AlmacenMemoria implements AlmacenOpenRouter {
  private readonly stats = new Map<string, StatsModelo>();
  private readonly lista: CambioModelo[] = [];
  private readonly kv = new Map<string, string>();

  leerStats(): StatsModelo[] {
    return [...this.stats.values()].map((s) => ({ ...s }));
  }
  guardarStats(s: StatsModelo): void {
    this.stats.set(s.modelo, { ...s });
  }
  registrarCambio(c: CambioModelo): void {
    this.lista.push({ ...c });
  }
  cambios(): CambioModelo[] {
    return this.lista.map((c) => ({ ...c }));
  }
  kvGet(clave: string): string | undefined {
    return this.kv.get(clave);
  }
  kvSet(clave: string, valor: string): void {
    this.kv.set(clave, valor);
  }
}

/** Cuántos cambios de modelo se conservan en `or_cambios`. */
const MAX_CAMBIOS = 1000;

/** Almacén persistente: or_modelos_stats, or_cambios y la tabla kv (claves con prefijo «or:»). */
export class AlmacenSqlite implements AlmacenOpenRouter {
  constructor(private readonly db: DB) {}

  leerStats(): StatsModelo[] {
    const filas = this.db.prepare('SELECT modelo, exitos, fallos, fallos_cuota, latencia_total_ms FROM or_modelos_stats').all() as {
      modelo: string;
      exitos: number;
      fallos: number;
      fallos_cuota: number;
      latencia_total_ms: number;
    }[];
    return filas.map((f) => ({ modelo: f.modelo, exitos: f.exitos, fallos: f.fallos, cuotas: f.fallos_cuota, latenciaTotalMs: f.latencia_total_ms }));
  }
  guardarStats(s: StatsModelo): void {
    this.db
      .prepare(
        `INSERT INTO or_modelos_stats (modelo, exitos, fallos, fallos_cuota, latencia_total_ms, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(modelo) DO UPDATE SET exitos = excluded.exitos, fallos = excluded.fallos, fallos_cuota = excluded.fallos_cuota,
         latencia_total_ms = excluded.latencia_total_ms, updated_at = excluded.updated_at`,
      )
      .run(s.modelo, s.exitos, s.fallos, s.cuotas, Math.round(s.latenciaTotalMs), new Date().toISOString());
  }
  registrarCambio(c: CambioModelo): void {
    this.db.prepare('INSERT INTO or_cambios (de, a, motivo, at) VALUES (?, ?, ?, ?)').run(c.de, c.a, c.motivo.slice(0, 500), new Date(c.ts).toISOString());
    this.db.prepare('DELETE FROM or_cambios WHERE id <= (SELECT MAX(id) FROM or_cambios) - ?').run(MAX_CAMBIOS);
  }
  cambios(): CambioModelo[] {
    const filas = this.db.prepare('SELECT de, a, motivo, at FROM or_cambios ORDER BY id').all() as { de: string | null; a: string | null; motivo: string; at: string }[];
    return filas.map((f) => ({ ts: Date.parse(f.at), de: f.de ?? '', a: f.a, motivo: f.motivo }));
  }
  kvGet(clave: string): string | undefined {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(`or:${clave}`) as { value: string } | undefined;
    return r?.value;
  }
  kvSet(clave: string, valor: string): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`or:${clave}`, valor);
  }
}
