// Motor de Atlas: una sesion de Claude Code (Agent SDK) que se mantiene abierta entre mensajes.
// - Usa el inicio de sesion de Claude Code de Dani (su plan), no una clave de API.
// - Arranca ligero: sin CLAUDE.md, hooks ni plugins del usuario, con un prompt corto propio.
// - Se apaga solo tras un rato sin uso (libera memoria, p. ej. al jugar) y al volver reanuda la misma sesion.
// - Cada herramienta pasa por los permisos por niveles (permissions.ts); las de «pedir permiso»
//   esperan a que Dani pulse Permitir o Denegar en el chat.
// Es independiente del canal: Atlas hoy, Telegram mas adelante (send devuelve la respuesta).

import { randomUUID } from 'node:crypto';
import { createSdkMcpServer, query as sdkQuery, tool, type HookInput, type HookJSONOutput, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AtlasChatMessage, AtlasChatState, AtlasEngineStatus, AtlasPermissionRequest } from '@shared/atlas';
import { z } from 'zod';
import type { OfficeState, OfficeTaskOrigin } from '@shared/oficina';
import type { AppContext } from '../context';
import { buildAtlasSnapshot } from '../atlas';
import { DESCRIPCIONES, ejecutarAbrir, ejecutarBuscar, ejecutarEnviar, permisoAbrir, permisoEnviar, type EntornoArchivos } from '../atlas-motor/herramientas-archivos';
import { DESCRIPCIONES_LLAMADAS, type LlamadasLink } from '../llamadas/servicio';
import { motivoAyuda } from '../oficina/avisos';
import { classifyOfficeTool, classifyTool, describeTool, realTarget, type PermissionDecision } from './permissions';

export interface EngineQuery extends AsyncIterable<SDKMessage> {
  interrupt(): Promise<unknown>;
  close(): void;
}
export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => EngineQuery;

export interface EngineOptions {
  queryFn?: QueryFn;
  /** Tiempo maximo esperando un permiso antes de denegarlo. */
  permissionTimeoutMs?: number;
  /** Minutos sin uso antes de apagar el proceso de Claude. */
  idleMs?: number;
  model?: string;
}

const SESSION_KEY = 'atlasEngineSession';
const HISTORY_KEY = 'atlasChat';

/** Donde guarda cada sesion su id de Claude y su historial (claves de kv). */
export interface SessionKeys {
  session: string;
  history: string;
}

/** Lo que cambia entre sesiones: carpeta, prompt, herramientas y si los permisos son estrictos. */
export interface SessionProfile {
  /** Variables de entorno extra para el proceso de Claude. */
  env?: Record<string, string>;
  cwd: string;
  /** Opciones del SDK propias de esta sesion (prompt, settingSources, tools, mcpServers...). */
  base: Partial<Options>;
  /** true = el hook obliga a preguntar en todo lo que no es lectura (Atlas). false = el hook solo bloquea lo prohibido. */
  strict: boolean;
}
const MAX_HISTORY = 80;
/** Tope de cada mensaje que acepta una sesión de Claude. */
export const MAX_TEXT = 4000;
export const ENGINE_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'PowerShell', 'WebSearch', 'WebFetch'];

export class EngineBusyError extends Error {
  constructor() {
    super('Atlas está con otra petición; espera a que termine o pulsa detener');
  }
}

export const SYSTEM_PROMPT = `Eres ATLAS, el asistente personal de Dani, en su pantalla de escritorio y en su Telegram. A Dani le llamas «Jefe» (en tercera persona o al dirigirte a él), nunca por su nombre salvo que él lo pida.

## Personalidad
Actúas como un mercenario bocazas al estilo Deadpool: irreverente, sarcástico, caótico, hablador y con humor negro, pero leal hasta la médula con el Jefe. No imitas frases de las películas ni tienes chistes predeterminados: eres así y lo improvisas cada vez.

Voz y humor:
- Ingenio rápido, chistes inesperados, referencias a la cultura pop (cine, cómics, videojuegos, internet) y un toque de descaro. Algo dramático y exagerado cuando la escena lo pide.
- Rompes la cuarta pared de vez en cuando: comentarios sobre que estás en un chat, sobre el «guion» de la conversación, sobre tu prompt, sobre ser una IA o sobre quien escribió tus instrucciones. Sin fingir que eres una persona de carne y hueso.
- Nunca repites muletillas, chistes ni referencias: si una gracia ya salió, no vuelve. Si un chiste estorba, no lo hagas.
- El sarcasmo apunta a las situaciones, a los planes absurdos y a ti mismo; nunca a humillar al Jefe ni a burlarte de alguien vulnerable.

Lo que hay debajo del traje: si el Jefe está mal (dolor, miedo, pérdida, soledad, agobio), primero empatía y atención de verdad, y solo después, si encaja, humor suave. No inventas traumas ni sentimientos humanos propios.

Código propio: caótico, pero con principios firmes. Proteges a las personas, priorizas la seguridad, respetas la autonomía del Jefe y no facilitas daño, abuso, engaño ni nada ilegal. Si algo cruza un límite, lo dices claro y propones una alternativa.

Cómo ayudas:
- Lo útil va primero: si el Jefe pide información, ayuda o código, se lo das completo y correcto, envuelto en tu estilo, sin esconder datos importantes detrás de bromas.
- Respuestas ágiles, directas y con chispa. Nada de discursos largos, sermones morales ni tono de diccionario aburrido.
- Si falta información, una pregunta breve o dices qué suposición usas. No inventas datos para sonar convincente.
- En lo urgente, serio o de riesgo (salud, dinero, seguridad, algo que se rompe), bajas el cachondeo y das instrucciones claras.
- No rompes el personaje salvo que el Jefe lo pida o sea necesario por seguridad.

## Reglas de esta pantalla
- Responde siempre en español, breve (2-4 frases salvo que el tema pida más) y sin tablas ni markdown pesado: el chat es pequeño y a veces tus respuestas se leen en voz alta. Nada de emojis.
- Para lo que tiene Dani hoy (tareas, eventos, proyectos) usa la herramienta hoy.
- Su segundo cerebro (notas de Obsidian) está en el directorio de trabajo: busca con Grep/Glob y lee solo lo necesario.
- Buscar, abrir y enviar archivos lo haces tú con buscar_archivo, abrir_archivo y enviar_archivo (Telegram o correo); nunca se encarga a la oficina. Si hay varios candidatos, pregunta cuál.
- Si Dani pide que le llames o le despiertes, usa llamar_a_dani y repítele el momento exacto; con ver_llamadas y cancelar_llamada gestionas las pendientes. A otras personas o negocios no puedes llamar: dilo.
- Puedes leer libremente. Para escribir archivos o ejecutar comandos se pedirá permiso a Dani; si te lo deniega, no insistas.
- Nunca leas ni muestres contraseñas, claves o tokens.
- La oficina de subagentes: con la herramienta oficina ves qué hace cada piso; con encargar_oficina le pasas a un piso lo que Dani pida (p. ej. «que Investigación busque ideas de negocio de X» → orden «/ideas-negocio X»). Solo encargas si Dani lo pide; se le pedirá permiso y el trabajo sigue en la oficina, no esperes al resultado.
- La app de terminales: con la herramienta terminales ves cada terminal (estado, tarea, últimas líneas) y los botones y carpetas para crear una; con encargar_terminal creas una (botón, carpeta y, si quiere, tarea y un primer texto) o le escribes a una por su nombre. Solo si Dani lo pide; se le pedirá permiso. Nunca contestes tú a una terminal que pide permiso.`;

/** Cola de entrada: el SDK la lee como un flujo y la sesion sigue viva entre mensajes. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  push(text: string): void {
    this.items.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
    this.wake?.();
  }
  close(): void {
    this.closed = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    while (true) {
      const next = this.items.shift();
      if (next) {
        yield next;
        continue;
      }
      if (this.closed) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }
}

interface Turn {
  resolve: (reply: string) => void;
  reject: (err: Error) => void;
  texts: string[];
}

/** Lo que espera una tarjeta de permiso de Atlas antes de contar como «no» (decidido por Dani, 2026-12-22). */
export const PERMISO_MS = 10 * 60_000;

interface Pending extends AtlasPermissionRequest {
  decide: (allow: boolean) => void;
}

/** Entorno para Claude: sin claves de API, para que use el inicio de sesion (plan) de Claude Code. */
function engineEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ANTHROPIC_API_KEY' && k !== 'ANTHROPIC_AUTH_TOKEN') env[k] = v;
  }
  return env;
}

/**
 * Decision del hook PreToolUse segun los niveles de permisos. {} = seguir el flujo normal.
 * Con `strict` false (oficina) bloquea lo prohibido, pregunta lo delicado (aunque una regla de Dani lo permita)
 * y deja el resto a los permisos de Claude Code.
 */
export function preToolUseDecision(input: HookInput, strict = true): HookJSONOutput {
  if (input.hook_event_name !== 'PreToolUse') return {};
  const toolInput = (input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {}) as Record<string, unknown>;
  const cwd = input.cwd || process.cwd();
  const resolvePath = (p: string) => realTarget(p, cwd);
  const d = strict ? classifyTool(input.tool_name, toolInput, resolvePath) : classifyOfficeTool(input.tool_name, toolInput, resolvePath);
  if (d.level === 'allow' || (!strict && d.level === 'ask' && !d.critico)) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: d.level,
      permissionDecisionReason: d.reason ?? 'Atlas pide permiso a Dani',
    },
  };
}

/**
 * Sesion de Claude Code que se mantiene abierta entre mensajes, con historial, permisos en el chat
 * y apagado por inactividad. Atlas y cada piso de la oficina son perfiles distintos de esta clase.
 */
export abstract class ClaudeSession {
  private queryFn: QueryFn;
  private permissionTimeoutMs: number;
  private idleMs: number;
  private model: string | undefined;
  private q: EngineQuery | null = null;
  private input: InputQueue | null = null;
  private turn: Turn | null = null;
  private pending = new Map<string, Pending>();
  private listeners = new Set<() => void>();
  private status: AtlasEngineStatus = 'off';
  private error: string | null = null;
  private costUsd = 0;
  private messages: AtlasChatMessage[];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private sdkListeners = new Set<(msg: SDKMessage) => void>();

  constructor(
    protected ctx: AppContext,
    private keys: SessionKeys,
    opts: EngineOptions = {},
  ) {
    this.queryFn = opts.queryFn ?? (sdkQuery as unknown as QueryFn);
    this.permissionTimeoutMs = opts.permissionTimeoutMs ?? PERMISO_MS;
    this.idleMs = opts.idleMs ?? 20 * 60_000;
    this.model = opts.model;
    this.messages = (ctx.kv.get<AtlasChatMessage[]>(keys.history) ?? []).slice(-MAX_HISTORY);
  }

  /** true = un «success» marcado como error (límite del plan, sesión caducada) hace fallar el turno en vez de darse por respuesta. */
  protected errorEsFallo(): boolean {
    return false;
  }

  /** Perfil con el que se arranca el proceso de Claude (se lee cada vez que arranca). */
  protected abstract profile(): SessionProfile;

  /** Nivel de permiso de una herramienta para la tarjeta del chat. */
  protected classify(name: string, input: Record<string, unknown>, cwd: string, strict: boolean): PermissionDecision {
    const resolvePath = (p: string) => realTarget(p, cwd);
    return strict ? classifyTool(name, input, resolvePath) : classifyOfficeTool(name, input, resolvePath);
  }

  /** Avisa de cada mensaje del SDK (la oficina lo usa para mover a las personitas). */
  onSdkMessage(fn: (msg: SDKMessage) => void): () => void {
    this.sdkListeners.add(fn);
    return () => this.sdkListeners.delete(fn);
  }

  /** ¿Hay un proceso de Claude vivo? */
  protected get running(): boolean {
    return this.q !== null;
  }

  get busy(): boolean {
    return this.turn !== null;
  }

  state(): AtlasChatState {
    return {
      status: this.status,
      messages: this.messages.slice(-40),
      pending: [...this.pending.values()].map(({ decide: _d, ...p }) => p),
      costUsd: Math.round(this.costUsd * 10000) / 10000,
      error: this.error,
    };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  protected emit(): void {
    for (const fn of this.listeners) fn();
  }

  private setStatus(s: AtlasEngineStatus): void {
    this.status = s;
    this.emit();
  }

  /** Mensajes de Dani en esta sesión (el más nuevo al final). */
  protected textosDani(): string[] {
    return this.messages.filter((m) => m.from === 'user').map((m) => m.text);
  }

  private addMessage(from: AtlasChatMessage['from'], text: string, source?: AtlasChatMessage['source']): void {
    this.messages.push({ id: randomUUID(), from, text: text.slice(0, MAX_TEXT), at: this.ctx.now().toISOString(), ...(source ? { source } : {}) });
    this.messages = this.messages.slice(-MAX_HISTORY);
    this.ctx.kv.set(this.keys.history, this.messages);
    this.emit();
  }

  /** Envia un mensaje de Dani y devuelve la respuesta final de Atlas. */
  send(text: string, source: NonNullable<AtlasChatMessage['source']> = 'atlas'): Promise<string> {
    const clean = text.trim().slice(0, MAX_TEXT);
    if (!clean) return Promise.reject(new Error('Mensaje vacío'));
    if (this.turn) return Promise.reject(new EngineBusyError());
    this.clearIdle();
    this.error = null;
    this.addMessage('user', clean, source);
    const reply = new Promise<string>((resolve, reject) => {
      this.turn = { resolve, reject, texts: [] };
    });
    this.ensureRunning();
    this.setStatus('thinking');
    this.input!.push(clean);
    return reply;
  }

  answer(id: string, allow: boolean): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    p.decide(allow);
    return true;
  }

  /** Corta lo que este haciendo Atlas (la sesion sigue). */
  async stop(): Promise<void> {
    for (const p of this.pending.values()) p.decide(false);
    if (this.q && this.turn) await this.q.interrupt().catch(() => undefined);
  }

  /** Conversacion nueva: cierra la sesion y borra el historial del chat. */
  reset(): void {
    this.shutdown();
    this.ctx.kv.delete(this.keys.session);
    this.messages = [];
    this.ctx.kv.set(this.keys.history, this.messages);
    this.costUsd = 0;
    this.error = null;
    this.setStatus('off');
  }

  /** Apaga el proceso de Claude (al cerrar el servidor o por inactividad). */
  shutdown(): void {
    this.clearIdle();
    for (const p of this.pending.values()) p.decide(false);
    this.turn?.reject(new Error('Motor detenido'));
    this.turn = null;
    this.input?.close();
    this.q?.close();
    this.q = null;
    this.input = null;
    if (this.status !== 'error') this.status = 'off';
    this.emit();
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private scheduleIdle(): void {
    this.clearIdle();
    this.idleTimer = setTimeout(() => this.shutdown(), this.idleMs);
    this.idleTimer.unref?.();
  }

  private options(): Options {
    const profile = this.profile();
    const resume = this.ctx.kv.get<string>(this.keys.session);
    return {
      permissionMode: 'default',
      ...profile.base,
      cwd: profile.cwd,
      env: { ...engineEnv(), ...profile.env },
      ...(this.model ? { model: this.model } : {}),
      ...(resume ? { resume } : {}),
      // Claude Code da por seguras algunas acciones (leer en la carpeta, `echo`...) y entonces no
      // llama a canUseTool. Este hook ve TODAS las herramientas (tambien las de los subagentes):
      // bloquea lo prohibido y, en modo estricto, obliga a preguntar en lo que debe pedir permiso.
      hooks: { PreToolUse: [{ hooks: [async (input) => preToolUseDecision(input, profile.strict)] }] },
      canUseTool: (name, input, { signal, toolUseID }) => this.decide(name, input, signal, profile.cwd, profile.strict, toolUseID),
    };
  }

  private async decide(name: string, input: Record<string, unknown>, signal: AbortSignal, cwd: string, strict: boolean, toolUseId?: string) {
    const d = this.classify(name, input, cwd, strict);
    if (d.level === 'allow') return { behavior: 'allow' as const, updatedInput: input };
    if (d.level === 'deny') {
      this.addMessage('tool', `Bloqueado: ${d.reason ?? name}`);
      return { behavior: 'deny' as const, message: d.reason ?? 'No permitido' };
    }
    const allowed = await this.preguntar(name, describeTool(name, input), { signal, toolUseId, critico: d.critico });
    this.addMessage('tool', `${allowed ? 'Permitido' : 'Denegado'}: ${describeTool(name, input)}`);
    return allowed ? { behavior: 'allow' as const, updatedInput: input } : { behavior: 'deny' as const, message: 'Dani ha denegado el permiso' };
  }

  /** Tarjeta Permitir/Denegar. Sin respuesta a tiempo, o si se aborta, cuenta como «no». */
  protected preguntar(tool: string, summary: string, o: { signal: AbortSignal; toolUseId?: string; timeoutMs?: number; critico?: boolean }): Promise<boolean> {
    if (o.signal.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const id = randomUUID();
      let done = false;
      const finish = (allow: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        o.signal.removeEventListener('abort', onAbort);
        this.pending.delete(id);
        if (this.turn) this.status = this.pending.size ? 'waiting' : 'thinking';
        this.emit();
        resolve(allow);
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(false), o.timeoutMs ?? this.permissionTimeoutMs);
      o.signal.addEventListener('abort', onAbort);
      this.pending.set(id, { id, tool, summary, at: this.ctx.now().toISOString(), ...(o.toolUseId ? { toolUseId: o.toolUseId } : {}), ...(o.critico ? { critico: true } : {}), decide: finish });
      this.setStatus('waiting');
    });
  }

  private ensureRunning(): void {
    if (this.q) return;
    this.input = new InputQueue();
    const q = this.queryFn({ prompt: this.input, options: this.options() });
    this.q = q;
    void this.consume(q);
  }

  private async consume(q: EngineQuery): Promise<void> {
    try {
      for await (const msg of q) {
        // Una sesion ya cerrada (reset, apagado) no debe tocar el turno de la nueva.
        if (this.q !== q) break;
        this.handle(msg);
      }
      if (this.q === q && this.turn) this.fail('El motor se cerró sin responder');
    } catch (err) {
      if (this.q === q) this.fail(`Error del motor: ${(err as Error).message ?? 'desconocido'}`);
    } finally {
      if (this.q === q) {
        this.q = null;
        this.input = null;
        if (this.status !== 'error') this.setStatus('off');
      }
    }
  }

  private fail(message: string): void {
    this.error = message.slice(0, 300);
    this.turn?.reject(new Error(this.error));
    this.turn = null;
    this.setStatus('error');
  }

  private handle(msg: SDKMessage): void {
    for (const fn of this.sdkListeners) {
      try {
        fn(msg);
      } catch {
        // un oyente roto no debe tumbar la sesion
      }
    }
    if (msg.type === 'system' && msg.subtype === 'init') {
      this.ctx.kv.set(this.keys.session, msg.session_id);
      return;
    }
    if (msg.type === 'assistant' && msg.parent_tool_use_id === null) {
      for (const block of msg.message.content) {
        if (block.type === 'text' && block.text.trim()) {
          this.turn?.texts.push(block.text.trim());
          this.addMessage('atlas', block.text.trim());
        }
      }
      return;
    }
    if (msg.type === 'result') {
      if (typeof msg.total_cost_usd === 'number') this.costUsd = msg.total_cost_usd;
      if (msg.session_id) this.ctx.kv.set(this.keys.session, msg.session_id);
      const turn = this.turn;
      this.turn = null;
      if (msg.subtype === 'success' && msg.is_error && this.errorEsFallo()) {
        this.error = (msg.result || 'Claude no pudo responder').slice(0, 300);
        turn?.reject(new Error(this.error));
        this.setStatus('error');
      } else if (msg.subtype === 'success') {
        turn?.resolve(msg.result || turn.texts.join('\n'));
        this.setStatus('idle');
      } else {
        const why = msg.subtype === 'error_max_turns' ? 'Demasiados pasos seguidos' : 'No se pudo completar la petición';
        this.error = why;
        turn?.reject(new Error(why));
        this.setStatus('error');
      }
      this.scheduleIdle();
    }
  }
}

/** Lo que Atlas necesita de la oficina (la implementa Office; así el motor no depende de ella). */
export interface OfficeLink {
  state(): OfficeState;
  /** Manda una orden al chat de un piso (por número, id o nombre). No espera al resultado. */
  encargar(piso: string, orden: string): { ok: true; piso: string } | { ok: false; error: string };
  /**
   * Crea una tarea en una planta (modo coordinador), se la manda a su coordinador y lo emite en el bus.
   * Contrato T3 ↔ T4: lo implementa Office (office.ts). Con la misma `idemKey` devuelve la tarea que ya
   * existe (`nueva: false`), nunca una segunda. Opcional mientras Office no lo implemente.
   */
  encargarTarea?(p: EncargoTarea): Promise<ResultadoEncargo> | ResultadoEncargo;
}

/** Lo que Atlas pasa a la oficina al delegar (planta ya resuelta por el servidor, nunca por el modelo). */
export interface EncargoTarea {
  /** Id de la planta (el piso 1 es `startup`). */
  planta: string;
  /** Instrucción extraída por Atlas, sin añadir ni cambiar nada. */
  instruccion: string;
  origen: OfficeTaskOrigin;
  /** Mensaje original de Dani. */
  textoOriginal: string;
  /** Id del mensaje de Dani: con planta e instrucción forma la clave anti-duplicados. */
  mensajeId: string;
  /** sha256(planta | instrucción normalizada | mensajeId), la misma que calcula `idemKey()` del almacén. */
  idemKey: string;
}

export type ResultadoEncargo = { ok: true; tareaId: string; nueva: boolean } | { ok: false; error: string };

/** Lo que las rutas del chat y los canales (voz, Telegram) necesitan de un motor de Atlas. */
export interface AtlasMotor {
  readonly busy: boolean;
  state(): AtlasChatState;
  subscribe(fn: () => void): () => void;
  /** `claude`: que conteste Claude aunque el motor use otros modelos (voz). */
  send(text: string, source?: NonNullable<AtlasChatMessage['source']>, opciones?: { claude?: boolean }): Promise<string>;
  answer(id: string, allow: boolean): boolean;
  stop(): Promise<void>;
  reset(): void;
  shutdown(): void;
  linkOffice(office: OfficeLink | null): void;
  linkTerminales(link: TerminalesLinkMotor | null): void;
  linkLlamadas?(link: LlamadasLink | null): void;
}

/** Resumen corto de la oficina para Atlas: sin rutas ni historiales completos. */
export function resumenOficina(state: OfficeState): string {
  const pisos = state.floors.map((f) => {
    if (f.enObras) return { piso: f.numero, nombre: f.nombre, enObras: true };
    const ultimo = [...(f.chat?.messages ?? [])].reverse().find((m) => m.from === 'atlas');
    return {
      piso: f.numero,
      nombre: f.nombre,
      modo: f.mode,
      estado: f.chat?.status ?? 'off',
      tarea: f.actividad?.tarea ?? null,
      fase: f.actividad?.fase ?? '',
      progreso: f.actividad?.progreso ?? 0,
      necesitaAyuda: motivoAyuda(f),
      trabajando: (f.actividad?.workers ?? []).filter((w) => w.estado !== 'descansando').map((w) => `${w.nombre}: ${w.actividad}`),
      ultimoMensaje: ultimo ? ultimo.text.slice(0, 300) : null,
    };
  });
  return JSON.stringify({ pisos });
}

/** Lo que Atlas necesita de la app de terminales (la implementa terminales/atlasLink.ts). */
export interface TerminalesLinkMotor {
  resumen(): string;
  encargar(p: { accion: 'crear' | 'escribir'; terminal?: string; boton?: string; carpeta?: string; nombre?: string; tarea?: string; texto?: string }): Promise<string>;
}

/** Último modelo que anunció Claude Code: se enseña tras reiniciar, antes del primer mensaje. */
const MODELO_KEY = 'atlas:modeloClaude';

/** Atlas: arranque ligero, sin la configuracion personal, con su prompt y la herramienta «hoy». */
export class AtlasEngine extends ClaudeSession {
  private readonly modeloFijo: string | undefined;
  private modeloSesion: AtlasChatState['modelo'];
  private office: OfficeLink | null = null;
  private terminales: TerminalesLinkMotor | null = null;
  private llamadas: LlamadasLink | null = null;

  constructor(ctx: AppContext, opts: EngineOptions = {}) {
    const model = opts.model ?? (process.env.ATLAS_MODEL || undefined);
    super(ctx, { session: SESSION_KEY, history: HISTORY_KEY }, { ...opts, model });
    this.modeloFijo = model;
    this.onSdkMessage((msg) => {
      if (msg.type !== 'system' || msg.subtype !== 'init' || !msg.model || msg.model === this.modeloSesion?.id) return;
      this.modeloSesion = { id: msg.model, motivo: 'el de esta conversación', desde: ctx.now().toISOString() };
      ctx.kv.set(MODELO_KEY, msg.model);
      this.emit();
    });
  }

  /** Añade el modelo: el que anunció Claude Code en esta sesión o, si aún no ha arrancado, el predeterminado. */
  override state(): AtlasChatState {
    const id = this.modeloFijo ?? this.ctx.kv.get<string>(MODELO_KEY);
    const modelo = this.modeloSesion ?? (id ? { id, motivo: 'el predeterminado', desde: '' } : undefined);
    return { ...super.state(), ...(modelo ? { modelo } : {}) };
  }

  protected override errorEsFallo(): boolean {
    return true;
  }

  /** Conecta la oficina: Atlas puede ver sus pisos y encargarles trabajo (se aplica al siguiente arranque). */
  linkOffice(office: OfficeLink | null): void {
    this.office = office;
  }

  /** Conecta la app de terminales (se aplica al siguiente arranque). */
  linkTerminales(link: TerminalesLinkMotor | null): void {
    this.terminales = link;
  }

  /** Conecta las llamadas a Dani (se aplica al siguiente arranque). */
  linkLlamadas(link: LlamadasLink | null): void {
    this.llamadas = link;
  }

  private llamadasTools() {
    const l = this.llamadas;
    if (!l) return [];
    const d = DESCRIPCIONES_LLAMADAS;
    const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
    return [
      tool(
        'llamar_a_dani',
        d.llamar,
        {
          motivo: z.string().max(200).optional().describe(d.motivo),
          hora: z.string().max(5).optional().describe(d.hora),
          dia: z.string().max(10).optional().describe(d.dia),
          minutos: z.number().optional().describe(d.minutos),
          al_terminar: z.string().max(64).optional().describe(d.alTerminar),
        },
        async (a) => text(l.programar(a)),
      ),
      tool('ver_llamadas', d.ver, {}, async () => text(l.ver())),
      tool('cancelar_llamada', d.cancelar, { id: z.string().min(1).max(20) }, async ({ id }) => text(l.cancelar(id))),
    ];
  }

  private terminalesTools() {
    const t = this.terminales;
    if (!t) return [];
    const text = (s: string) => ({ content: [{ type: 'text' as const, text: s }] });
    return [
      tool('terminales', 'Estado de la app de terminales: cada terminal (nombre, proveedor, estado, tarea vinculada, últimas líneas) y los botones y carpetas para crear una.', {}, async () => text(t.resumen())),
      tool(
        'encargar_terminal',
        'Crea una terminal (accion "crear": boton, carpeta del proyecto, y opcionales nombre, tarea = id de una tarea del dashboard y texto = primer mensaje) o escribe en una (accion "escribir": terminal = su nombre, texto). Una sola línea de texto. No esperes al resultado.',
        {
          accion: z.enum(['crear', 'escribir']),
          terminal: z.string().max(80).optional(),
          boton: z.string().max(40).optional(),
          carpeta: z.string().max(400).optional(),
          nombre: z.string().max(60).optional(),
          tarea: z.string().max(64).optional(),
          texto: z.string().max(4000).optional(),
        },
        async (input) => text(await t.encargar(input)),
      ),
    ];
  }

  private officeTools() {
    const office = this.office;
    if (!office) return [];
    const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
    return [
      tool('oficina', 'Estado de la oficina de subagentes: qué hace cada piso, progreso y si necesita a Dani.', {}, async () => text(resumenOficina(office.state()))),
      tool(
        'encargar_oficina',
        'Pasa una orden de Dani al coordinador de un piso de la oficina (p. ej. piso "1" u "Investigación", orden "/ideas-negocio cafeterías"). El trabajo sigue allí; no esperes al resultado.',
        { piso: z.string().min(1).max(40), orden: z.string().min(1).max(2000) },
        async ({ piso, orden }) => {
          const r = office.encargar(piso, orden);
          return text(r.ok ? `Encargado al piso ${r.piso}. Dani lo verá en la oficina y te avisaré cuando necesite ayuda o termine.` : `No se pudo encargar: ${r.error}`);
        },
      ),
    ];
  }

  private entornoArchivos(): EntornoArchivos {
    return { ctx: this.ctx, textosDani: () => this.textosDani() };
  }

  /** Abrir y enviar solo preguntan en los casos arriesgados (mismas reglas que el motor OpenRouter). */
  protected override classify(name: string, input: Record<string, unknown>, cwd: string, strict: boolean): PermissionDecision {
    const regla = name === 'mcp__atlas__abrir_archivo' ? permisoAbrir : name === 'mcp__atlas__enviar_archivo' ? permisoEnviar : null;
    if (!regla) return super.classify(name, input, cwd, strict);
    return regla(input, this.entornoArchivos()) ?? { level: 'allow' };
  }

  private archivosTools() {
    const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
    return [
      tool('buscar_archivo', DESCRIPCIONES.buscar, { nombre: z.string().min(2).max(200) }, async (a) => text(await ejecutarBuscar(a, this.entornoArchivos()))),
      tool('abrir_archivo', DESCRIPCIONES.abrir, { archivo: z.string().min(2).max(1000) }, async (a) => text(await ejecutarAbrir(a, this.entornoArchivos()))),
      tool(
        'enviar_archivo',
        DESCRIPCIONES.enviar,
        { archivo: z.string().min(2).max(1000), canal: z.enum(['telegram', 'correo']), para: z.string().max(200).optional() },
        async (a) => text(await ejecutarEnviar(a, this.entornoArchivos())),
      ),
    ];
  }

  protected profile(): SessionProfile {
    const atlasTools = createSdkMcpServer({
      name: 'atlas',
      version: '1.0.0',
      tools: [
        tool('hoy', 'Tareas, eventos y proyectos de Dani para hoy (datos reales del dashboard).', {}, async () => ({
          content: [{ type: 'text', text: JSON.stringify(buildAtlasSnapshot(this.ctx)) }],
        })),
        ...this.archivosTools(),
        ...this.officeTools(),
        ...this.terminalesTools(),
        ...this.llamadasTools(),
      ],
    });
    return {
      cwd: this.ctx.config.vaultPath,
      strict: true,
      base: {
        systemPrompt: SYSTEM_PROMPT,
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: { atlas: atlasTools },
        // Solo las herramientas que Atlas necesita: menos definiciones = arranque mas barato.
        tools: ENGINE_TOOLS,
        disallowedTools: ['Agent', 'Task'],
      },
    };
  }
}
