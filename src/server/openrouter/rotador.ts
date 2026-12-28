// Rotador de modelos: lista por prioridad con el estado de cada uno (disponible o enfriando).
// Recuperación perezosa: cuando un modelo cumple su espera vuelve a ser elegible en la siguiente petición,
// sin sondeos periódicos (gastan la cuota diaria). Nunca hay bucles infinitos: máx. 5 intentos y 90 s por mensaje.

import { statsVacias, type AlmacenOpenRouter, type StatsModelo } from './almacen';
import { ErrorOpenRouter, type LimitesCuota, type TipoError } from './cliente';

/** Espera creciente tras cada cuota de modelo (minutos); la última es el máximo. */
export const ESCALERA_ESPERA_MIN = [1, 5, 15, 60, 180, 360];
export const MAX_INTENTOS = 5;
export const MAX_MS_MENSAJE = 90_000;
const HORA_MS = 3600_000;
const MIN_CUOTA_SONDEO = 0.2;

export type Resultado = { ok: true; latenciaMs: number } | { ok: false; error: { tipo: TipoError; mensaje?: string; limites?: LimitesCuota } };

/**
 * Qué hacer tras informar un resultado:
 * - ok: éxito.
 * - siguiente: el modelo queda enfriando; se pasa al siguiente.
 * - red: fallo de red; se reintenta una vez en el mismo modelo y luego se pasa al siguiente sin enfriarlo.
 * - omitir: no sirve para este mensaje (contexto, generación) pero no se enfría.
 * - pausa: cuota diaria de la cuenta agotada; todo se pausa hasta el reinicio.
 * - fatal: error que ningún otro modelo arreglaría (sin crédito).
 */
export type Accion = 'ok' | 'siguiente' | 'red' | 'omitir' | 'pausa' | 'fatal';

export interface EstadoModelo {
  modelo: string;
  estado: 'disponible' | 'enfriando';
  /** Marca de tiempo (ms) en que vuelve a estar disponible. */
  hasta?: number;
  avisos: number;
}

export interface AvisoRotador {
  tipo: 'cuota.agotada';
  hasta: number;
  mensaje: string;
}

export interface OpcionesRotador {
  ahora?: () => number;
  alAvisar?: (a: AvisoRotador) => void;
  maxIntentos?: number;
  maxMs?: number;
}

export function mensajeCuotaDiaria(hasta: number): string {
  const d = new Date(hasta);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `Se ha agotado la cuota diaria gratuita de OpenRouter de tu cuenta; vuelve a estar disponible hacia las ${hh}:${mm}.`;
}

/** Próximas 00:00 UTC. */
export function proximaMedianocheUtc(ahora: number): number {
  const d = new Date(ahora);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export function sondeoActivo(valor: string | undefined): boolean {
  return valor?.trim() === '1';
}

function comoErrorOR(e: unknown): ErrorOpenRouter {
  if (e instanceof ErrorOpenRouter) return e;
  return new ErrorOpenRouter('generacion', (e as Error)?.message ?? 'Error desconocido');
}

export class Rotador {
  private readonly ahora: () => number;
  private readonly maxIntentos: number;
  private readonly maxMs: number;
  private readonly alAvisar?: (a: AvisoRotador) => void;
  private readonly enfriamiento = new Map<string, { hasta: number; avisos: number }>();
  private readonly avisos = new Map<string, number>();
  private readonly stats = new Map<string, StatsModelo>();
  private pausaHasta = 0;

  /** `prioridad` devuelve los ids de modelo de mayor a menor prioridad (p. ej. desde `ordenar`). */
  constructor(
    private readonly prioridad: () => string[],
    private readonly almacen: AlmacenOpenRouter,
    o: OpcionesRotador = {},
  ) {
    this.ahora = o.ahora ?? Date.now;
    this.maxIntentos = o.maxIntentos ?? MAX_INTENTOS;
    this.maxMs = o.maxMs ?? MAX_MS_MENSAJE;
    this.alAvisar = o.alAvisar;
    for (const s of almacen.leerStats()) this.stats.set(s.modelo, s);
  }

  /** Hasta cuándo está pausada toda la cuenta (0 si no lo está). */
  pausadoHasta(): number {
    return this.pausaHasta > this.ahora() ? this.pausaHasta : 0;
  }

  /** El modelo disponible con más prioridad; null si no hay ninguno o la cuenta está pausada. */
  elegir(excluir?: ReadonlySet<string>): string | null {
    if (this.pausadoHasta()) return null;
    const t = this.ahora();
    for (const m of this.prioridad()) {
      if (excluir?.has(m)) continue;
      const e = this.enfriamiento.get(m);
      if (!e || e.hasta <= t) return m;
    }
    return null;
  }

  estado(): { pausadoHasta: number; modelos: EstadoModelo[] } {
    const t = this.ahora();
    return {
      pausadoHasta: this.pausadoHasta(),
      modelos: this.prioridad().map((modelo) => {
        const e = this.enfriamiento.get(modelo);
        const enfriando = !!e && e.hasta > t;
        return { modelo, estado: enfriando ? 'enfriando' : 'disponible', hasta: enfriando ? e!.hasta : undefined, avisos: this.avisos.get(modelo) ?? 0 };
      }),
    };
  }

  private anotar(modelo: string, cambio: (s: StatsModelo) => void): void {
    const s = this.stats.get(modelo) ?? statsVacias(modelo);
    cambio(s);
    this.stats.set(modelo, s);
    this.almacen.guardarStats(s);
  }

  informar(modelo: string, r: Resultado): Accion {
    const t = this.ahora();
    if (r.ok) {
      this.anotar(modelo, (s) => {
        s.exitos++;
        s.latenciaTotalMs += r.latenciaMs;
      });
      this.avisos.set(modelo, 0);
      this.enfriamiento.delete(modelo);
      return 'ok';
    }
    const { tipo, limites } = r.error;
    switch (tipo) {
      case 'cuota-modelo': {
        const n = (this.avisos.get(modelo) ?? 0) + 1;
        this.avisos.set(modelo, n);
        const maxMs = ESCALERA_ESPERA_MIN[ESCALERA_ESPERA_MIN.length - 1]! * 60_000;
        const escalera = ESCALERA_ESPERA_MIN[Math.min(n, ESCALERA_ESPERA_MIN.length) - 1]! * 60_000;
        const reset = limites?.reinicioMs !== undefined ? limites.reinicioMs - t : 0;
        const espera = reset > 0 ? Math.min(reset, maxMs) : escalera;
        this.enfriamiento.set(modelo, { hasta: t + espera, avisos: n });
        this.anotar(modelo, (s) => {
          s.fallos++;
          s.cuotas++;
        });
        this.almacen.registrarCambio({ ts: t, de: modelo, a: this.elegir(), motivo: r.error.mensaje ?? 'cuota-modelo' });
        return 'siguiente';
      }
      case 'cuota-diaria-cuenta': {
        const hasta = limites?.reinicioMs !== undefined && limites.reinicioMs > t ? limites.reinicioMs : proximaMedianocheUtc(t);
        this.pausaHasta = hasta;
        this.anotar(modelo, (s) => {
          s.fallos++;
          s.cuotas++;
        });
        this.almacen.registrarCambio({ ts: t, de: modelo, a: null, motivo: 'cuota-diaria-cuenta' });
        this.alAvisar?.({ tipo: 'cuota.agotada', hasta, mensaje: mensajeCuotaDiaria(hasta) });
        return 'pausa';
      }
      case 'sin-credito':
        this.anotar(modelo, (s) => s.fallos++);
        return 'fatal';
      case 'red':
        this.anotar(modelo, (s) => s.fallos++);
        return 'red';
      default:
        // contexto y generación: no sirve para este mensaje, pero el modelo no se enfría.
        this.anotar(modelo, (s) => s.fallos++);
        return 'omitir';
    }
  }

  /**
   * Ejecuta `fn` con el mejor modelo disponible y rota ante los fallos. Respeta el máximo de intentos y de
   * tiempo por mensaje. `fn` recibe el modelo y el tiempo que queda (ms) para usarlo como timeout.
   */
  async ejecutar<T>(fn: (modelo: string, restanteMs: number) => Promise<T>): Promise<{ modelo: string; valor: T }> {
    const inicio = this.ahora();
    const omitidos = new Set<string>();
    const reintentados = new Set<string>();
    let ultimo: ErrorOpenRouter | undefined;
    for (let intento = 0; intento < this.maxIntentos; intento++) {
      const restante = this.maxMs - (this.ahora() - inicio);
      if (restante <= 0) break;
      const modelo = this.elegir(omitidos);
      if (!modelo) break;
      const t0 = this.ahora();
      try {
        const valor = await conPlazo(fn(modelo, restante), restante);
        this.informar(modelo, { ok: true, latenciaMs: this.ahora() - t0 });
        return { modelo, valor };
      } catch (e) {
        const err = comoErrorOR(e);
        ultimo = err;
        const accion = this.informar(modelo, { ok: false, error: { tipo: err.tipo, mensaje: err.message, limites: err.limites } });
        if (accion === 'pausa') throw new ErrorOpenRouter('cuota-diaria-cuenta', mensajeCuotaDiaria(this.pausaHasta), err.status, err.limites);
        if (accion === 'fatal') throw err;
        if (accion === 'omitir') omitidos.add(modelo);
        if (accion === 'red') {
          if (reintentados.has(modelo)) omitidos.add(modelo);
          else reintentados.add(modelo);
        }
      }
    }
    const hasta = this.pausadoHasta();
    if (hasta) throw new ErrorOpenRouter('cuota-diaria-cuenta', mensajeCuotaDiaria(hasta));
    const detalle = ultimo ? ` Último error: ${ultimo.message}` : '';
    throw new ErrorOpenRouter(ultimo?.tipo ?? 'cuota-modelo', `No hay ningún modelo gratuito disponible ahora mismo.${detalle}`, ultimo?.status, ultimo?.limites);
  }

  /**
   * Sondeo opcional (OPENROUTER_SONDEO=1): como mucho uno por modelo cada hora y nunca con la cuota diaria
   * restante por debajo del 20 %. `fraccionRestante` es 0-1 (undefined si se desconoce). Si devuelve true,
   * anota el sondeo: el llamador debe hacerlo de verdad.
   */
  permiteSondeo(modelo: string, fraccionRestante?: number): boolean {
    if (fraccionRestante !== undefined && fraccionRestante < MIN_CUOTA_SONDEO) return false;
    if (this.pausadoHasta()) return false;
    const clave = `openrouter:sondeo:${modelo}`;
    const t = this.ahora();
    const previo = Number(this.almacen.kvGet(clave) ?? 0);
    if (previo && t - previo < HORA_MS) return false;
    this.almacen.kvSet(clave, String(t));
    return true;
  }
}

/** Impone el plazo aunque `fn` no respete su timeout: al vencer, cuenta como error de red. */
function conPlazo<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const plazo = new Promise<never>((_, rechazar) => {
    t = setTimeout(() => rechazar(new ErrorOpenRouter('red', `Tiempo agotado (${Math.round(ms / 1000)} s)`)), ms);
  });
  return Promise.race([p, plazo]).finally(() => clearTimeout(t));
}
