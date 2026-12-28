// Montaje de OpenRouter para el servidor (paso 12): un cliente, un catálogo y un rotador compartidos por
// Atlas y por los subagentes gratuitos de la oficina. Nada toca la red al crearse: el catálogo se carga
// (o refresca cada 6 h) justo antes de la primera llamada. Sin OPENROUTER_API_KEY no hay modelos y el
// motor de Atlas da su mensaje claro (o pasa a la reserva de Claude con ATLAS_RESERVA_CLAUDE=1).

import type { DB } from '../db/db';
import { AlmacenSqlite, type AlmacenOpenRouter } from './almacen';
import { Catalogo, listaDeEntorno } from './catalogo';
import { ClienteOpenRouter, ErrorOpenRouter, claveDesdeEntorno, type FetchFn, type PeticionChat, type RespuestaChat } from './cliente';
import { ordenar } from './puntuacion';
import { Rotador, type AvisoRotador, type OpcionesRotador } from './rotador';

/** Rotador que asegura el catálogo cargado antes de elegir modelo. */
class RotadorConCatalogo extends Rotador {
  constructor(
    prioridad: () => string[],
    almacen: AlmacenOpenRouter,
    o: OpcionesRotador,
    private readonly preparar: () => Promise<void>,
  ) {
    super(prioridad, almacen, o);
  }

  override async ejecutar<T>(fn: (modelo: string, restanteMs: number) => Promise<T>): Promise<{ modelo: string; valor: T }> {
    await this.preparar();
    return super.ejecutar(fn);
  }
}

export interface PiezasOpenRouter {
  /** Hay clave: las llamadas pueden salir. */
  activo: boolean;
  rotador: Rotador;
  catalogo: Catalogo | null;
  chat(p: PeticionChat, timeoutMs: number): Promise<RespuestaChat>;
  contextoDe(modelo: string): number | undefined;
}

export interface OpcionesMontaje {
  /** Por defecto, OPENROUTER_API_KEY del entorno. null = sin clave. */
  apiKey?: string | null;
  alAvisar?: (a: AvisoRotador) => void;
  /** Para pruebas: almacén y fetch propios. */
  almacen?: AlmacenOpenRouter;
  fetch?: FetchFn;
}

export function montarOpenRouter(db: DB, o: OpcionesMontaje = {}): PiezasOpenRouter {
  const apiKey = o.apiKey === undefined ? claveDesdeEntorno() : o.apiKey;
  const almacen = o.almacen ?? new AlmacenSqlite(db);
  const filtro = { favoritos: listaDeEntorno(process.env.OPENROUTER_FAVORITOS), excluidos: listaDeEntorno(process.env.OPENROUTER_EXCLUIDOS) };
  const cliente = apiKey ? new ClienteOpenRouter({ apiKey, ...(o.fetch ? { fetch: o.fetch } : {}) }) : null;
  const catalogo = cliente ? new Catalogo(cliente, almacen, { filtro }) : null;

  let cargando: Promise<void> | null = null;
  const preparar = async () => {
    if (!catalogo) return;
    // Una sola carga a la vez; si falla (sin red y sin copia en kv), no hay modelos y el rotador lo dice.
    cargando ??= catalogo.cargar().catch((e) => console.error('[openrouter] no se pudo cargar el catálogo:', (e as Error).message));
    try {
      await cargando;
    } finally {
      cargando = null;
    }
  };
  const prioridad = () => (catalogo ? ordenar(catalogo.listar(true), almacen.leerStats(), filtro, Date.now()).map((p) => p.modelo.id) : []);
  const rotador = new RotadorConCatalogo(prioridad, almacen, { alAvisar: o.alAvisar }, preparar);

  return {
    activo: !!cliente,
    rotador,
    catalogo,
    chat: (p, timeoutMs) => {
      if (!cliente) return Promise.reject(new ErrorOpenRouter('sin-credito', 'Falta OPENROUTER_API_KEY en .env'));
      return cliente.chat(p, timeoutMs);
    },
    contextoDe: (modelo) => catalogo?.listar(false).find((m) => m.id === modelo)?.contexto,
  };
}
