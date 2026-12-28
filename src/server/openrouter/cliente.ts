// Cliente de OpenRouter (API compatible con OpenAI). El fetch se inyecta para poder probar.
// La clave solo se lee del entorno del servidor (config.ts carga el .env): nunca se registra ni se serializa.

import '../config';

export type TipoError = 'cuota-modelo' | 'cuota-diaria-cuenta' | 'sin-credito' | 'contexto' | 'red' | 'generacion';

/** Límites devueltos en las cabeceras X-RateLimit-*. `reinicioMs` es una marca de tiempo absoluta (ms). */
export interface LimitesCuota {
  limite?: number;
  restante?: number;
  reinicioMs?: number;
}

export class ErrorOpenRouter extends Error {
  constructor(
    readonly tipo: TipoError,
    mensaje: string,
    readonly status?: number,
    readonly limites?: LimitesCuota,
  ) {
    super(mensaje);
    this.name = 'ErrorOpenRouter';
  }
}

export interface EntradaClasificar {
  status?: number | null;
  cuerpo?: string;
  limites?: LimitesCuota;
  /** Excepción de red o de timeout (fetch lanzó en lugar de responder). */
  error?: unknown;
}

export function clasificarError(e: EntradaClasificar): TipoError {
  const status = e.status ?? null;
  const cuerpo = (e.cuerpo ?? '').toLowerCase();
  if (status === null) return e.error !== undefined ? 'red' : 'generacion';
  if (status === 402) return 'sin-credito';
  if (status === 429) {
    if (cuerpo.includes('free-models-per-day') || e.limites?.restante === 0) return 'cuota-diaria-cuenta';
    return 'cuota-modelo';
  }
  if (status === 400 && /context.{0,20}(length|window)|too long|maximum context|exceeds? .{0,30}(tokens|context)/.test(cuerpo)) {
    return 'contexto';
  }
  if (status === 408 || status >= 500) return 'red';
  return 'generacion';
}

export function leerLimites(h: { get(nombre: string): string | null }): LimitesCuota {
  const num = (n: string) => {
    const v = h.get(n);
    if (v === null || v.trim() === '') return undefined;
    const x = Number(v);
    return Number.isFinite(x) ? x : undefined;
  };
  const reset = num('x-ratelimit-reset');
  let reinicioMs: number | undefined;
  if (reset !== undefined) reinicioMs = reset > 1e11 ? reset : reset > 1e8 ? reset * 1000 : undefined;
  return { limite: num('x-ratelimit-limit'), restante: num('x-ratelimit-remaining'), reinicioMs };
}

export interface MensajeChat {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: LlamadaHerramienta[];
  tool_call_id?: string;
}

export interface LlamadaHerramienta {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface HerramientaChat {
  type: 'function';
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

export interface PeticionChat {
  model: string;
  messages: MensajeChat[];
  tools?: HerramientaChat[];
  temperature?: number;
  max_tokens?: number;
}

export interface RespuestaChat {
  modelo: string;
  mensaje: MensajeChat;
  finish: string | null;
  uso?: { prompt: number; completion: number };
  limites: LimitesCuota;
}

export interface ModeloApi {
  id: string;
  name?: string;
  created?: number;
  context_length?: number;
  pricing?: { prompt?: string | number; completion?: string | number };
  supported_parameters?: string[];
}

export interface InfoClave {
  etiqueta?: string;
  uso?: number;
  limite?: number | null;
  limiteRestante?: number | null;
  gratuita?: boolean;
  /** Respuesta original de /key (no incluye la clave). */
  bruto: Record<string, unknown>;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface OpcionesCliente {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
}

export function claveDesdeEntorno(): string | undefined {
  const v = process.env.OPENROUTER_API_KEY?.trim();
  return v ? v : undefined;
}

export class ClienteOpenRouter {
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;
  private readonly apiKey: string;

  constructor(o: OpcionesCliente) {
    if (!o.apiKey) throw new Error('Falta OPENROUTER_API_KEY.');
    this.apiKey = o.apiKey;
    this.baseUrl = (o.baseUrl ?? 'https://openrouter.ai/api/v1').replace(/\/$/, '');
    this.fetchFn = o.fetch ?? ((u, i) => fetch(u, i));
    this.timeoutMs = o.timeoutMs ?? 60_000;
  }

  /** Llama por GET o POST y devuelve el JSON; ante cualquier fallo lanza ErrorOpenRouter ya clasificado. */
  private async llamar(ruta: string, init: { method: 'GET' | 'POST'; body?: unknown }, timeoutMs?: number): Promise<{ json: any; limites: LimitesCuota }> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs ?? this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${ruta}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': 'PersonalOS Atlas',
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new ErrorOpenRouter('red', `Sin respuesta de OpenRouter: ${(e as Error).message}`);
    } finally {
      clearTimeout(t);
    }
    const limites = leerLimites(res.headers);
    const texto = await res.text().catch(() => '');
    let json: any = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      /* cuerpo no JSON */
    }
    // OpenRouter a veces devuelve 200 con {error:{code,...}} cuando falla el proveedor.
    const codigoInterno = res.ok && json?.error ? Number(json.error.code) : NaN;
    const status = Number.isFinite(codigoInterno) ? codigoInterno : res.status;
    if (!res.ok || Number.isFinite(codigoInterno)) {
      const msgApi = typeof json?.error?.message === 'string' ? json.error.message : '';
      const tipo = clasificarError({ status, cuerpo: `${msgApi} ${texto}`, limites });
      throw new ErrorOpenRouter(tipo, msgApi || `HTTP ${status}`, status, limites);
    }
    return { json, limites };
  }

  async chat(p: PeticionChat, timeoutMs?: number): Promise<RespuestaChat> {
    const { json, limites } = await this.llamar('/chat/completions', { method: 'POST', body: p }, timeoutMs);
    const eleccion = json?.choices?.[0];
    if (!eleccion?.message) throw new ErrorOpenRouter('generacion', 'Respuesta de OpenRouter sin mensaje.', 200, limites);
    return {
      modelo: String(json.model ?? p.model),
      mensaje: eleccion.message as MensajeChat,
      finish: eleccion.finish_reason ?? null,
      uso: json.usage ? { prompt: Number(json.usage.prompt_tokens ?? 0), completion: Number(json.usage.completion_tokens ?? 0) } : undefined,
      limites,
    };
  }

  async modelos(): Promise<ModeloApi[]> {
    const { json } = await this.llamar('/models', { method: 'GET' });
    return Array.isArray(json?.data) ? (json.data as ModeloApi[]) : [];
  }

  /** Estado de la cuenta (GET /api/v1/key). */
  async clave(): Promise<InfoClave> {
    const { json } = await this.llamar('/key', { method: 'GET' });
    const d = (json?.data ?? {}) as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === 'number' ? v : v === null ? null : undefined);
    return {
      etiqueta: typeof d.label === 'string' ? d.label : undefined,
      uso: typeof d.usage === 'number' ? d.usage : undefined,
      limite: n(d.limit),
      limiteRestante: n(d.limit_remaining),
      gratuita: typeof d.is_free_tier === 'boolean' ? d.is_free_tier : undefined,
      bruto: d,
    };
  }
}
