// Catálogo de modelos gratuitos de OpenRouter. Sin listas escritas a mano: todo sale de GET /api/v1/models.

import type { AlmacenOpenRouter } from './almacen';
import type { ModeloApi } from './cliente';

export interface ModeloCatalogo {
  id: string;
  nombre: string;
  contexto: number;
  herramientas: boolean;
  razonamiento: boolean;
  /** Fecha de creación en ms (0 si se desconoce). */
  creado: number;
}

export interface FiltroCatalogo {
  favoritos: string[];
  excluidos: string[];
}

export const REFRESCO_CATALOGO_MS = 6 * 3600_000;
const CLAVE_KV = 'openrouter:catalogo';

const esCero = (v: unknown) => v !== undefined && v !== null && Number(v) === 0;

export function esGratuito(m: ModeloApi): boolean {
  // «openrouter/*» (p. ej. openrouter/free) son repartidores, no modelos: no se puede puntuar ni enfriar.
  if (m.id.startsWith('openrouter/')) return false;
  return m.id.endsWith(':free') || (esCero(m.pricing?.prompt) && esCero(m.pricing?.completion));
}

export function aModeloCatalogo(m: ModeloApi): ModeloCatalogo {
  const params = m.supported_parameters ?? [];
  return {
    id: m.id,
    nombre: m.name ?? m.id,
    contexto: Number(m.context_length ?? 0) || 0,
    herramientas: params.includes('tools'),
    razonamiento: params.includes('reasoning') || params.includes('include_reasoning'),
    creado: m.created ? m.created * 1000 : 0,
  };
}

/** Quita el sufijo «:free» para comparar «foo/bar» con «foo/bar:free». */
const base = (id: string) => id.replace(/:free$/, '');

export function coincide(lista: string[], id: string): boolean {
  return lista.some((x) => x === id || base(x) === base(id));
}

/** Lista separada por comas (OPENROUTER_FAVORITOS, OPENROUTER_EXCLUIDOS). */
export function listaDeEntorno(valor: string | undefined): string[] {
  return (valor ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export interface FuenteModelos {
  modelos(): Promise<ModeloApi[]>;
}

export interface OpcionesCatalogo {
  ahora?: () => number;
  refrescoMs?: number;
  filtro?: Partial<FiltroCatalogo>;
}

interface Guardado {
  ts: number;
  modelos: ModeloCatalogo[];
}

export class Catalogo {
  private cache: Guardado | null = null;
  private readonly ahora: () => number;
  private readonly refrescoMs: number;
  readonly filtro: FiltroCatalogo;

  constructor(
    private readonly fuente: FuenteModelos,
    private readonly almacen: AlmacenOpenRouter,
    o: OpcionesCatalogo = {},
  ) {
    this.ahora = o.ahora ?? Date.now;
    this.refrescoMs = o.refrescoMs ?? REFRESCO_CATALOGO_MS;
    this.filtro = { favoritos: o.filtro?.favoritos ?? [], excluidos: o.filtro?.excluidos ?? [] };
  }

  private leerKv(): Guardado | null {
    try {
      const raw = this.almacen.kvGet(CLAVE_KV);
      return raw ? (JSON.parse(raw) as Guardado) : null;
    } catch {
      return null;
    }
  }

  /** Refresca si han pasado 6 h; si no hay red usa lo guardado en kv (arranque sin conexión). */
  async cargar(forzar = false): Promise<void> {
    this.cache ??= this.leerKv();
    const vigente = this.cache !== null && this.ahora() - this.cache.ts < this.refrescoMs;
    if (vigente && !forzar) return;
    try {
      const gratuitos = (await this.fuente.modelos()).filter(esGratuito).map(aModeloCatalogo);
      this.cache = { ts: this.ahora(), modelos: gratuitos };
      this.almacen.kvSet(CLAVE_KV, JSON.stringify(this.cache));
    } catch (e) {
      if (!this.cache) throw e;
    }
  }

  /** Gratuitos, sin excluidos y con los favoritos primero. `conHerramientas` exige tools (Atlas). */
  listar(conHerramientas = true): ModeloCatalogo[] {
    this.cache ??= this.leerKv(); // recién arrancado: lo último guardado, sin tocar la red
    const todos = (this.cache?.modelos ?? []).filter((m) => !coincide(this.filtro.excluidos, m.id) && (!conHerramientas || m.herramientas));
    const fav = todos.filter((m) => coincide(this.filtro.favoritos, m.id));
    return [...fav, ...todos.filter((m) => !coincide(this.filtro.favoritos, m.id))];
  }
}
