// Capa de IA desacoplada. Si no hay proveedor configurado, todas las funciones
// de IA responden 503 con un mensaje claro y la app sigue funcionando.
// La clave vive solo en el servidor; nunca se envia al navegador ni se registra.

import { tmpdir } from 'node:os';
import Anthropic from '@anthropic-ai/sdk';
import { query as sdkQuery, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AppContext } from '../context';
import { ApiError } from '../http';
import { todayIn } from '@shared/time';

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiRequest {
  system: string;
  messages: AiMessage[];
  image?: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string };
  /** JSON Schema para respuestas estructuradas. */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
}

export interface AiProvider {
  readonly name: string;
  complete(req: AiRequest): Promise<string>;
}

class AnthropicProvider implements AiProvider {
  readonly name = 'anthropic';
  private client: Anthropic;

  constructor(
    apiKey: string,
    private model: string,
  ) {
    this.client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 });
  }

  async complete(req: AiRequest): Promise<string> {
    const last = req.messages[req.messages.length - 1];
    const history: Anthropic.Beta.BetaMessageParam[] = req.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content }));
    const lastContent: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (req.image) {
      lastContent.push({ type: 'image', source: { type: 'base64', media_type: req.image.mediaType, data: req.image.base64 } });
    }
    lastContent.push({ type: 'text', text: last?.content ?? '' });

    try {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: req.maxTokens ?? 4000,
        // Si el modelo rechaza la peticion por politica, el servidor reintenta con su configuracion por defecto.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: req.system,
        output_config: { effort: 'low', ...(req.jsonSchema ? { format: { type: 'json_schema', schema: req.jsonSchema } } : {}) },
        messages: [...history, { role: 'user', content: lastContent }],
      });
      if (response.stop_reason === 'refusal') throw new ApiError(502, 'El proveedor de IA ha rechazado la petición');
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('');
      if (!text) throw new ApiError(502, 'El proveedor de IA no devolvió contenido');
      return text;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Anthropic.AuthenticationError) throw new ApiError(502, 'Clave de IA no válida');
      if (err instanceof Anthropic.RateLimitError) throw new ApiError(429, 'Límite del proveedor de IA alcanzado, prueba más tarde');
      if (err instanceof Anthropic.BadRequestError) throw new ApiError(502, 'Petición de IA rechazada por el proveedor');
      if (err instanceof Anthropic.APIError) throw new ApiError(502, `Error del proveedor de IA (${err.status ?? 'red'})`);
      throw new ApiError(502, 'No se pudo contactar con el proveedor de IA');
    }
  }
}

type SdkQueryFn = (args: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }) => AsyncIterable<SDKMessage>;

/**
 * Proveedor que usa la sesion de Claude Code de Dani (su suscripcion), sin clave de API.
 * Consulta de un solo turno: sin herramientas, sin ajustes de usuario y sin guardar la sesion.
 */
export class ClaudeCodeProvider implements AiProvider {
  readonly name = 'claude-code';

  constructor(
    private model: string,
    private queryFn: SdkQueryFn = sdkQuery as unknown as SdkQueryFn,
  ) {}

  async complete(req: AiRequest): Promise<string> {
    const last = req.messages[req.messages.length - 1];
    const history = req.messages.slice(0, -1);
    const question = last?.content ?? '';
    const text = history.length
      ? `Conversación anterior:\n${history.map((m) => `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.content}`).join('\n')}\n\nMensaje actual del usuario:\n${question}`
      : question;

    // Sin claves de API: debe usarse el inicio de sesion (plan) de Claude Code.
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && k !== 'ANTHROPIC_API_KEY' && k !== 'ANTHROPIC_AUTH_TOKEN') env[k] = v;
    }

    const options: Options = {
      model: this.model,
      systemPrompt: req.system,
      tools: [],
      settingSources: [],
      persistSession: false,
      maxTurns: 3,
      cwd: tmpdir(),
      env,
      ...(req.jsonSchema ? { outputFormat: { type: 'json_schema', schema: req.jsonSchema } } : {}),
    };

    let prompt: string | AsyncIterable<SDKUserMessage> = text;
    if (req.image) {
      const content = [
        { type: 'image' as const, source: { type: 'base64' as const, media_type: req.image.mediaType, data: req.image.base64 } },
        { type: 'text' as const, text },
      ];
      prompt = (async function* () {
        yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null } as SDKUserMessage;
      })();
    }

    try {
      let result: SDKMessage | undefined;
      for await (const msg of this.queryFn({ prompt, options })) {
        if (msg.type === 'result') result = msg;
      }
      const r = result as (SDKMessage & { is_error?: boolean; result?: string; structured_output?: unknown }) | undefined;
      if (!r || r.is_error) throw sessionError(r?.result);
      const out = r.structured_output !== undefined ? JSON.stringify(r.structured_output) : (r.result ?? '');
      if (!out) throw new ApiError(502, 'El proveedor de IA no devolvió contenido');
      return out;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw sessionError(err instanceof Error ? err.message : undefined);
    }
  }
}

/** Error legible cuando la sesion de Claude Code no puede responder (sobre todo, login caducado). */
function sessionError(detail?: string): ApiError {
  if (detail && /authenticate|log ?in|time limit|not logged/i.test(detail)) {
    return new ApiError(502, 'La sesión de Claude Code ha caducado. Ejecuta «claude auth login» en una terminal y vuelve a intentarlo.');
  }
  return new ApiError(502, 'La sesión de Claude no pudo responder. Comprueba que Claude Code tiene la sesión iniciada.');
}

export function createAiProvider(ctx: AppContext): AiProvider | null {
  const { provider, apiKey, model } = ctx.config.ai;
  if (provider === 'anthropic' && apiKey) return new AnthropicProvider(apiKey, model);
  if (provider === 'claude-code') return new ClaudeCodeProvider(model);
  return null;
}

/** Envuelve el proveedor con el limite diario de llamadas (control de costes). */
export async function runAi(ctx: AppContext, ai: AiProvider | null, req: AiRequest): Promise<string> {
  if (!ai) {
    throw new ApiError(503, 'No hay un proveedor de IA configurado. Consulta docs/INTEGRACIONES.md (AI_PROVIDER y ANTHROPIC_API_KEY).');
  }
  const date = todayIn(ctx.timeZone(), ctx.now());
  const row = ctx.db.prepare('SELECT calls FROM ai_usage WHERE date = ?').get(date) as { calls: number } | undefined;
  if ((row?.calls ?? 0) >= ctx.config.ai.dailyLimit) {
    throw new ApiError(429, `Límite diario de ${ctx.config.ai.dailyLimit} llamadas de IA alcanzado (AI_DAILY_CALL_LIMIT).`);
  }
  ctx.db
    .prepare('INSERT INTO ai_usage (date, calls) VALUES (?, 1) ON CONFLICT(date) DO UPDATE SET calls = calls + 1')
    .run(date);
  return ai.complete(req);
}
