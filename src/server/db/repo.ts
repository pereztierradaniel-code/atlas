// Repositorio generico: traduce entre filas SQLite (snake_case) y entidades (camelCase).

import { randomUUID } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import type { DB } from './db';

type ColType = 'text' | 'num' | 'bool' | 'json';

export interface TableSpec {
  table: string;
  columns: Record<string, ColType>;
  /** Orden por defecto en los listados. */
  orderBy: string;
}

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/(\d+)/g, '$1');
const quote = (c: string) => `"${c}"`;

export interface ListOptions {
  where?: string[];
  params?: SQLInputValue[];
  orderBy?: string;
  limit?: number;
}

export interface BaseRow {
  id: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export class Repo<T extends BaseRow> {
  readonly cols: string[];

  constructor(
    private db: DB,
    readonly spec: TableSpec,
  ) {
    this.cols = Object.keys(spec.columns);
  }

  column(field: string): string {
    if (field === 'isDemo' || field === 'createdAt' || field === 'updatedAt' || field === 'id') return quote(snake(field));
    if (!(field in this.spec.columns)) throw new Error(`Campo desconocido: ${field}`);
    return quote(snake(field));
  }

  private fromRow(row: Record<string, unknown>): T {
    const out: Record<string, unknown> = {
      id: row.id,
      isDemo: row.is_demo === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    for (const [field, type] of Object.entries(this.spec.columns)) {
      const v = row[snake(field)];
      if (v === null || v === undefined) out[field] = null;
      else if (type === 'bool') out[field] = v === 1;
      else if (type === 'json') out[field] = JSON.parse(String(v));
      else out[field] = v;
    }
    return out as T;
  }

  private toValue(field: string, v: unknown): SQLInputValue {
    const type = this.spec.columns[field];
    if (v === null || v === undefined) return null;
    if (type === 'bool') return v ? 1 : 0;
    if (type === 'json') return JSON.stringify(v);
    return v as SQLInputValue;
  }

  list(opts: ListOptions = {}): T[] {
    const where = opts.where?.length ? `WHERE ${opts.where.join(' AND ')}` : '';
    const limit = opts.limit ? `LIMIT ${Math.floor(opts.limit)}` : '';
    const sql = `SELECT * FROM ${this.spec.table} ${where} ORDER BY ${opts.orderBy ?? this.spec.orderBy} ${limit}`;
    return (this.db.prepare(sql).all(...(opts.params ?? [])) as Record<string, unknown>[]).map((r) => this.fromRow(r));
  }

  get(id: string): T | undefined {
    const row = this.db.prepare(`SELECT * FROM ${this.spec.table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? this.fromRow(row) : undefined;
  }

  insert(data: Partial<Omit<T, 'createdAt' | 'updatedAt'>>): T {
    const now = new Date().toISOString();
    const id = (data.id as string | undefined) ?? randomUUID();
    const fields = this.cols.filter((c) => c in data);
    const sql = `INSERT INTO ${this.spec.table} (id, is_demo, created_at, updated_at${fields.map((f) => `, ${quote(snake(f))}`).join('')})
      VALUES (?, ?, ?, ?${fields.map(() => ', ?').join('')})`;
    this.db
      .prepare(sql)
      .run(id, data.isDemo ? 1 : 0, now, now, ...fields.map((f) => this.toValue(f, (data as Record<string, unknown>)[f])));
    return this.get(id)!;
  }

  /** Inserta con fecha de creacion explicita (datos de demostracion historicos). */
  insertAt(data: Partial<Omit<T, 'createdAt' | 'updatedAt'>>, createdAt: string): T {
    const row = this.insert(data);
    this.db.prepare(`UPDATE ${this.spec.table} SET created_at = ?, updated_at = ? WHERE id = ?`).run(createdAt, createdAt, row.id);
    return this.get(row.id)!;
  }

  update(id: string, patch: Partial<T>): T | undefined {
    const fields = this.cols.filter((c) => c in patch);
    const extra: string[] = [];
    const extraVals: SQLInputValue[] = [];
    if ('isDemo' in patch) {
      extra.push('is_demo = ?');
      extraVals.push(patch.isDemo ? 1 : 0);
    }
    const sets = [...fields.map((f) => `${quote(snake(f))} = ?`), ...extra, 'updated_at = ?'];
    this.db
      .prepare(`UPDATE ${this.spec.table} SET ${sets.join(', ')} WHERE id = ?`)
      .run(
        ...fields.map((f) => this.toValue(f, (patch as Record<string, unknown>)[f])),
        ...extraVals,
        new Date().toISOString(),
        id,
      );
    return this.get(id);
  }

  delete(id: string): boolean {
    return Number(this.db.prepare(`DELETE FROM ${this.spec.table} WHERE id = ?`).run(id).changes) > 0;
  }

  deleteDemo(): number {
    return Number(this.db.prepare(`DELETE FROM ${this.spec.table} WHERE is_demo = 1`).run().changes);
  }

  count(isDemo: boolean): number {
    const r = this.db.prepare(`SELECT COUNT(*) AS n FROM ${this.spec.table} WHERE is_demo = ?`).get(isDemo ? 1 : 0) as { n: number };
    return Number(r.n);
  }
}
