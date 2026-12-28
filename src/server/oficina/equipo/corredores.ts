// Dos formas de ejecutar un subagente de la planta de Investigación:
// - CorredorClaude: `query` del Agent SDK con haiku, sonnet u opus y el inicio de sesión de Claude Code
//   de Dani (sin clave de API). Herramientas limitadas (búsqueda web y lectura) y turnos acotados.
// - CorredorOpenRouter: modelos gratuitos con el rotador. Sin herramientas ni web (P4/P5).

import { query as sdkQuery, type HookInput, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { preToolUseDecision } from '../../engine/engine';
import { describeTool } from '../../engine/permissions';
import { ErrorOpenRouter, type PeticionChat, type RespuestaChat } from '../../openrouter/cliente';
import { tipoModelo, type EsGratuitoFn } from './plan';

export interface EntradaCorredor {
  agenteId: string;
  /** Modelo tal como viene en el plan («claude-haiku», «or:auto», «or:<id>»...). */
  modelo: string;
  rol: string;
  /** Instrucción completa, con los resultados de sus dependencias y, si hay, las indicaciones de revisión. */
  instruccion: string;
  herramientas: string[];
  skill?: string;
  cwd: string;
  signal: AbortSignal;
  /** Cada herramienta o paso del subagente (va al historial y al bus). */
  alHerramienta(nombre: string, texto: string): void;
  /** Tokens nuevos gastados (se van sumando a la tarea para imponer el tope en marcha). */
  alUso(tokens: number): void;
}

export interface SalidaCorredor {
  resultado: string;
  tokensIn: number;
  tokensOut: number;
  coste: number;
  /** Modelo que respondió de verdad (p. ej. el gratuito que eligió el rotador). */
  modeloUsado?: string;
}

export interface Corredor {
  ejecutar(e: EntradaCorredor): Promise<SalidaCorredor>;
}

export class AbortadoError extends Error {
  constructor(motivo = 'Agente detenido') {
    super(motivo);
  }
}

const PROMPT_SUBAGENTE = `Eres un subagente de la planta de Investigación de la oficina de Dani. Tu función: {rol}.
Haz SOLO la parte que te encargan, con rigor: cita las fuentes (URL) de cada dato que saques de Internet, distingue datos comprobados de estimaciones y di claramente lo que no hayas podido confirmar. No inventes cifras.
Responde en español con un informe en Markdown claro y completo pero sin relleno. Nunca leas ni muestres contraseñas, claves o tokens.`;

const PROMPT_GRATUITO = `${PROMPT_SUBAGENTE}
No tienes acceso a Internet: trabaja con lo que se te da y con tu conocimiento general, y avisa de que tus datos pueden estar desactualizados.`;

/** Nombres de variables que suelen guardar secretos (OPENROUTER_API_KEY, TELEGRAM_BOT_TOKEN, ...). */
const VARIABLE_SECRETA = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|SESSION|PRIVATE/i;

/**
 * Entorno para los subagentes: sin claves de API (usan el inicio de sesión del plan de Claude Code) ni
 * ningún otro secreto del servidor. Las `CLAUDE_*` se conservan porque las necesita el propio Claude Code.
 */
export function entornoSinClaves(origen: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(origen)) {
    if (v === undefined || k === 'ANTHROPIC_API_KEY' || k === 'ANTHROPIC_AUTH_TOKEN') continue;
    if (VARIABLE_SECRETA.test(k) && !k.startsWith('CLAUDE_')) continue;
    env[k] = v;
  }
  return env;
}

export type ConsultaSimple = (p: { prompt: string; options: Options }) => AsyncIterable<SDKMessage> & { close?: () => void };

export interface OpcionesCorredorClaude {
  queryFn?: ConsultaSimple;
  maxTurns?: number;
}

/** Ejecuta un subagente Claude (haiku, sonnet u opus) con el Agent SDK. */
export class CorredorClaude implements Corredor {
  private readonly queryFn: ConsultaSimple;
  private readonly maxTurns: number;

  constructor(o: OpcionesCorredorClaude = {}) {
    this.queryFn = o.queryFn ?? (sdkQuery as unknown as ConsultaSimple);
    this.maxTurns = o.maxTurns ?? 25;
  }

  async ejecutar(e: EntradaCorredor): Promise<SalidaCorredor> {
    const tipo = tipoModelo(e.modelo);
    if (tipo?.tipo !== 'claude') throw new Error(`modelo no válido para Claude: ${e.modelo}`);
    if (e.signal.aborted) throw new AbortadoError();
    const herramientas = [...new Set([...e.herramientas, ...(e.skill ? ['Skill'] : [])])];
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    e.signal.addEventListener('abort', onAbort);
    const options: Options = {
      model: tipo.alias,
      cwd: e.cwd,
      env: entornoSinClaves(),
      systemPrompt: PROMPT_SUBAGENTE.replace('{rol}', e.rol),
      // Sin skill: aislado (sin CLAUDE.md, plugins ni hooks). Con skill: se cargan las de Dani.
      settingSources: e.skill ? ['user', 'project'] : [],
      strictMcpConfig: true,
      mcpServers: {},
      tools: herramientas,
      allowedTools: herramientas,
      disallowedTools: ['Agent', 'Task', 'Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit'],
      // Lo que no está en allowedTools se deniega sin preguntar: nadie mira la tarjeta de un subagente.
      permissionMode: 'dontAsk',
      maxTurns: this.maxTurns,
      abortController: abort,
      hooks: { PreToolUse: [{ hooks: [async (input: HookInput) => preToolUseDecision(input, false)] }] },
    };
    const prompt = e.skill ? `Usa la skill ${e.skill} para esta tarea.\n\n${e.instruccion}` : e.instruccion;
    const q = this.queryFn({ prompt, options });
    const vistos = new Map<string, number>();
    let acumulado = 0;
    const contar = (n: number) => {
      if (n > 0) {
        acumulado += n;
        e.alUso(n);
      }
    };
    try {
      for await (const msg of q) {
        if (e.signal.aborted) throw new AbortadoError();
        if (msg.type === 'assistant') {
          const m = msg.message as unknown as { id?: string; content?: unknown[]; usage?: Record<string, number> };
          for (const b of (m.content ?? []) as { type: string; name?: string; input?: Record<string, unknown> }[]) {
            if (b.type === 'tool_use' && b.name) e.alHerramienta(b.name, describeTool(b.name, b.input ?? {}));
          }
          // El SDK puede repetir el mismo mensaje de la API en varios bloques: se cuenta su último uso una vez.
          if (m.usage && m.id) {
            const total = (m.usage.input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0) + (m.usage.output_tokens ?? 0);
            const previo = vistos.get(m.id) ?? 0;
            if (total > previo) {
              vistos.set(m.id, total);
              contar(total - previo);
            }
          }
        } else if (msg.type === 'result') {
          const u = msg.usage as unknown as Record<string, number>;
          const tokensIn = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
          const tokensOut = u.output_tokens ?? 0;
          contar(tokensIn + tokensOut - acumulado);
          if (msg.subtype !== 'success') {
            const errs = 'errors' in msg && Array.isArray(msg.errors) ? msg.errors.join('; ') : '';
            throw new Error(msg.subtype === 'error_max_turns' ? 'El subagente llegó al máximo de pasos' : `El subagente falló${errs ? `: ${errs}` : ''}`);
          }
          return { resultado: msg.result, tokensIn, tokensOut, coste: msg.total_cost_usd ?? 0, modeloUsado: e.modelo };
        }
      }
      if (e.signal.aborted) throw new AbortadoError();
      throw new Error('El subagente se cerró sin responder');
    } catch (err) {
      if (e.signal.aborted) throw new AbortadoError();
      throw err;
    } finally {
      e.signal.removeEventListener('abort', onAbort);
      q.close?.();
    }
  }
}

/** Lo que el corredor gratuito necesita de OpenRouter (cliente + rotador ya montados). */
export interface FuenteOpenRouter {
  chat(p: PeticionChat, timeoutMs?: number): Promise<RespuestaChat>;
  rotador: { ejecutar<T>(fn: (modelo: string, restanteMs: number) => Promise<T>): Promise<{ modelo: string; valor: T }> };
}

/** Ejecuta un subagente con un gratuito de OpenRouter: «or:auto» usa el rotador; «or:<id>» prueba ese y, si no responde, rota. */
export class CorredorOpenRouter implements Corredor {
  constructor(
    private readonly fuente: FuenteOpenRouter | null,
    private readonly o: { esGratuito?: EsGratuitoFn; maxTokens?: number; timeoutMs?: number } = {},
  ) {}

  async ejecutar(e: EntradaCorredor): Promise<SalidaCorredor> {
    const tipo = tipoModelo(e.modelo, this.o.esGratuito);
    if (tipo?.tipo !== 'openrouter') throw new Error(`modelo no válido para OpenRouter: ${e.modelo}`);
    if (!this.fuente) throw new Error('Falta OPENROUTER_API_KEY: los modelos gratuitos no están disponibles');
    if (e.signal.aborted) throw new AbortadoError();
    const fuente = this.fuente;
    const peticion = (model: string): PeticionChat => ({
      model,
      messages: [
        { role: 'system', content: PROMPT_GRATUITO.replace('{rol}', e.rol) },
        { role: 'user', content: e.instruccion },
      ],
      max_tokens: this.o.maxTokens ?? 4000,
    });
    const trabajo = (async (): Promise<RespuestaChat> => {
      if (tipo.id !== 'auto') {
        try {
          return await fuente.chat(peticion(tipo.id), this.o.timeoutMs ?? 90_000);
        } catch (err) {
          if (err instanceof ErrorOpenRouter && (err.tipo === 'sin-credito' || err.tipo === 'cuota-diaria-cuenta')) throw err;
          e.alHerramienta('cambio-modelo', `${tipo.id} no respondió (${(err as Error).message}); paso al rotador`);
        }
      }
      return (await fuente.rotador.ejecutar((modelo, restante) => fuente.chat(peticion(modelo), restante))).valor;
    })();
    const r = await conAbort(trabajo, e.signal);
    const tokensIn = r.uso?.prompt ?? 0;
    const tokensOut = r.uso?.completion ?? 0;
    if (tokensIn + tokensOut > 0) e.alUso(tokensIn + tokensOut);
    const texto = (r.mensaje.content ?? '').trim();
    if (!texto) throw new Error(`${r.modelo} devolvió una respuesta vacía`);
    return { resultado: texto, tokensIn, tokensOut, coste: 0, modeloUsado: `or:${r.modelo}` };
  }
}

/**
 * El cliente de OpenRouter no acepta señal de aborto: al cortar se ignora su respuesta, pero se espera a que
 * la petición acabe (como mucho su plazo de 90 s) para que el hueco del semáforo no se libere antes de tiempo.
 */
async function conAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    const v = await p;
    if (signal.aborted) throw new AbortadoError();
    return v;
  } catch (err) {
    if (signal.aborted) throw new AbortadoError();
    throw err;
  }
}

/** Elige el corredor según el modelo del plan. */
export function elegirCorredor(claude: Corredor, openrouter: Corredor): (modelo: string) => Corredor {
  return (modelo) => (modelo.startsWith('or:') ? openrouter : claude);
}
