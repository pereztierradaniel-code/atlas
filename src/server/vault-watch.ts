// Vigilante de la bóveda (rediseño 2026-12, entrega C): un único fs.watch recursivo para todo el
// servidor, que solo funciona mientras alguien escucha. Agrupa los cambios de 250 ms en un aviso
// con las rutas .md tocadas (sin carpetas ocultas ni excluidas). Lo usa GET /vault/events (SSE).

import { watch, type FSWatcher } from 'node:fs';

export interface CambioBoveda {
  paths: string[];
  at: string;
}

/** Ruta relativa con «/» si es una nota que interesa; null si no. */
export function relevante(rel: string, exclude: string[]): string | null {
  const p = rel.split('\\').join('/');
  const parts = p.split('/');
  if (!p.toLowerCase().endsWith('.md')) return null;
  if (parts.some((x) => x.startsWith('.') || x === 'node_modules')) return null;
  const top = parts[0]!.normalize('NFC').toLowerCase();
  if (parts.length > 1 && exclude.some((e) => e.normalize('NFC').toLowerCase() === top)) return null;
  return p;
}

export class VaultWatcher {
  private w: FSWatcher | null = null;
  private subs = new Set<(e: CambioBoveda) => void>();
  private pendientes = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly agruparMs: number;

  constructor(
    private readonly root: () => string,
    private readonly exclude: () => string[],
    opts: { agruparMs?: number; log?: (t: string) => void } = {},
  ) {
    this.agruparMs = opts.agruparMs ?? 250;
    this.log = opts.log ?? ((t) => console.error(t));
  }
  private readonly log: (t: string) => void;

  get activo(): boolean {
    return this.w !== null;
  }

  subscribe(fn: (e: CambioBoveda) => void): () => void {
    this.subs.add(fn);
    if (!this.w) this.arrancar();
    return () => {
      this.subs.delete(fn);
      if (!this.subs.size) this.parar();
    };
  }

  private arrancar(): void {
    try {
      this.w = watch(this.root(), { recursive: true }, (_ev, name) => {
        if (!name) return;
        const p = relevante(String(name), this.exclude());
        if (!p) return;
        this.pendientes.add(p);
        this.timer ??= setTimeout(() => this.emitir(), this.agruparMs);
      });
      this.w.on('error', (err) => {
        this.log(`[vault-watch] ${err.message}`);
        this.parar();
      });
    } catch (err) {
      this.log(`[vault-watch] no se pudo vigilar la bóveda: ${(err as Error).message}`);
      this.w = null;
    }
  }

  private emitir(): void {
    this.timer = null;
    if (!this.pendientes.size) return;
    const e = { paths: [...this.pendientes], at: new Date().toISOString() };
    this.pendientes.clear();
    for (const fn of this.subs) fn(e);
  }

  private parar(): void {
    this.w?.close();
    this.w = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pendientes.clear();
  }

  close(): void {
    this.subs.clear();
    this.parar();
  }
}
