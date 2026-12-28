// Comprueba que el modelo del coordinador (OFICINA_INVESTIGACION_MODELO, por defecto claude-opus-5-5) es el
// que de verdad arranca: el mensaje `system/init` del SDK trae el modelo. Si no coincide o no está
// disponible, la tarea falla con un error visible. Nunca se sustituye en silencio por otro modelo.

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import { MODELO_INVESTIGACION_POR_DEFECTO } from '../plantas/registro';
import { entornoSinClaves, type ConsultaSimple } from './corredores';

export function modeloCoordinador(env: Record<string, string | undefined> = process.env): string {
  return env.OFICINA_INVESTIGACION_MODELO?.trim() || MODELO_INVESTIGACION_POR_DEFECTO;
}

/** «claude-opus-5-5» → «Claude Opus 5.5 no está disponible en tu suscripción». */
export function mensajeNoDisponible(modelo: string): string {
  const m = /^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)/.exec(modelo);
  const nombre = m ? `Claude ${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}` : modelo;
  return `${nombre} no está disponible en tu suscripción`;
}

/** ¿El modelo del init es el pedido? Admite sufijos del CLI como «[1m]» o una fecha. */
export function modeloCoincide(pedido: string, delInit: string | undefined): boolean {
  if (!delInit) return false;
  const limpio = (s: string) => s.trim().toLowerCase().replace(/\[[^\]]*\]$/, '');
  const a = limpio(pedido);
  const b = limpio(delInit);
  return b === a || b.startsWith(`${a}-`) || b.startsWith(`${a}@`);
}

/** ¿Un error del SDK o de la API indica que el modelo no existe o no está permitido? */
export function pareceModeloNoDisponible(texto: string): boolean {
  return /not_found_error|model[^.]{0,60}(not (found|available|exist)|may not exist|does not exist|no access|not allowed)|invalid model|unknown model|no (est[aá] )?disponible/i.test(texto);
}

export type ResultadoVerificacion = { ok: true; modelo: string } | { ok: false; modelo: string; error: string };

/** Arranca una consulta mínima con el modelo y comprueba el init y la respuesta. */
export async function verificarModelo(modelo: string, o: { queryFn?: ConsultaSimple; cwd?: string; timeoutMs?: number } = {}): Promise<ResultadoVerificacion> {
  const queryFn = o.queryFn ?? (sdkQuery as unknown as ConsultaSimple);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), o.timeoutMs ?? 120_000);
  const options: Options = {
    model: modelo,
    cwd: o.cwd ?? process.cwd(),
    env: entornoSinClaves(),
    systemPrompt: 'Responde solo con la palabra: listo',
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: {},
    tools: [],
    maxTurns: 1,
    abortController: abort,
  };
  const q = queryFn({ prompt: 'listo', options });
  const no = (detalle?: string): ResultadoVerificacion => ({ ok: false, modelo, error: `${mensajeNoDisponible(modelo)}${detalle ? ` (${detalle})` : ''}` });
  let init: string | undefined;
  try {
    for await (const msg of q as AsyncIterable<SDKMessage>) {
      if (msg.type === 'system' && msg.subtype === 'init') {
        init = msg.model;
        if (!modeloCoincide(modelo, init)) return no(`arrancó con «${init}»`);
      } else if (msg.type === 'assistant' && 'error' in msg && msg.error) {
        return no(String(msg.error));
      } else if (msg.type === 'result') {
        if (msg.subtype === 'success' && !msg.is_error) return init ? { ok: true, modelo: init } : no('sin mensaje de inicio');
        const detalle = msg.subtype === 'success' ? msg.result : msg.errors?.join('; ');
        return no(detalle?.slice(0, 200) || msg.subtype);
      }
    }
    return no('la consulta se cerró sin respuesta');
  } catch (err) {
    return no((err as Error).message?.slice(0, 200));
  } finally {
    clearTimeout(timer);
    q.close?.();
  }
}
