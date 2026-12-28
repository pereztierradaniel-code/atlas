// Motor de Atlas con modelos gratuitos de OpenRouter (fase 5, paso 6).
// - Misma interfaz pública que AtlasEngine (AtlasMotor) y mismo historial en kv (`atlasChat`).
// - Bucle de herramientas propio: el contexto se reenvía completo (recortado al contexto del modelo) en
//   cada llamada, así que si el rotador cambia de modelo a mitad del turno el nuevo lo recibe todo.
// - El destino de una delegación lo decide el servidor (`resolverPlanta` sobre el último mensaje de Dani),
//   nunca el modelo. Sin planta, la respuesta es literalmente PREGUNTA_PLANTA.
// - Con la cuota diaria de la cuenta agotada sale un mensaje claro (y un aviso de tipo error). Si
//   ATLAS_RESERVA_CLAUDE=1, ese turno lo atiende el motor de Claude.
// - Paso 7: escucha el bus de tareas y añade al chat, sin gastar tokens, el resultado de cada tarea.

import { randomUUID } from 'node:crypto';
import type { AtlasChatAttachment, AtlasChatMessage, AtlasChatState, AtlasEngineStatus, AtlasPermissionRequest } from '@shared/atlas';
import type { OfficeTask, OfficeTaskStatus } from '@shared/oficina';
import type { AppContext } from '../context';
import { EngineBusyError, PERMISO_MS, SYSTEM_PROMPT, MAX_TEXT as MAX_TEXT_CLAUDE, type AtlasMotor, type OfficeLink, type TerminalesLinkMotor } from '../engine/engine';
import type { LlamadasLink } from '../llamadas/servicio';
import { guardarAviso } from '../oficina/avisos';
import { registroPlantas } from '../oficina/plantas/registro';
import { idemKey } from '../oficina/tareas/almacen';
import type { TaskBus } from '../oficina/tareas/bus';
import { ErrorOpenRouter, type MensajeChat, type PeticionChat, type RespuestaChat } from '../openrouter/cliente';
import type { Rotador } from '../openrouter/rotador';
import { esEncargo, esPeticionDeArchivo, PREGUNTA_PLANTA, resolverPlanta, type PlantaResuelta } from './delegacion';
import { herramientasAtlas, MAX_RESULTADO, type EntornoHerramientas, type HerramientaAtlas } from './herramientas';

const HISTORY_KEY = 'atlasChat';
const MAX_HISTORY = 80;
/** Máximo de un mensaje del chat (igual que la ruta /api/atlas/chat): caben prompts largos pegados. */
export const MAX_TEXT = 20_000;
/** Caracteres del encargo que se enseñan en la tarjeta de permiso (la tarea lleva el texto entero). */
const MAX_TARJETA = 200;

/** Respuestas fijas de la delegación directa (sin modelo). */
export const FRASES_DELEGACION = {
  creada: (planta: string) => `Hecho: he creado la tarea en ${planta}. Te aviso aquí cuando termine.`,
  yaExistia: (planta: string) => `Esa tarea ya estaba creada en ${planta}. Te aviso aquí cuando termine.`,
  denegada: 'De acuerdo, no la delego.',
  sinOficina: 'La oficina no admite tareas ahora mismo: no he podido delegarla.',
  error: (motivo: string) => `No he podido crear la tarea: ${motivo}`,
};
/** Mensajes del historial que se mandan al modelo (luego se recortan al contexto). */
const HISTORIAL_MODELO = 30;
/** Llamadas al modelo por turno (cada una con sus 5 intentos y 90 s del rotador). */
export const MAX_PASOS = 8;
const CONTEXTO_POR_DEFECTO = 32_000;
/** Estados de tarea de los que se avisa en el chat. */
const ESTADOS_ENTREGA = new Set<OfficeTaskStatus>(['terminada', 'fallida', 'interrumpida', 'cancelada']);

const REGLAS = `## Reglas de esta pantalla
- Responde siempre en español, breve (2-4 frases salvo que el tema pida más) y sin tablas ni markdown pesado: el chat es pequeño y a veces tus respuestas se leen en voz alta. Nada de emojis.
- Buscar, abrir y enviar archivos lo haces SIEMPRE tú, nunca se delega: buscar_archivo (por nombre, en el ordenador y en el segundo cerebro), abrir_archivo y enviar_archivo (Telegram o correo). No uses comandos para eso. Si hay varios candidatos, pregunta cuál. No digas que algo está abierto o enviado sin que la herramienta lo confirme.
- Lo sencillo lo resuelves tú con tus herramientas: hoy (tareas, eventos y proyectos de Dani), buscar_cerebro y leer_nota (su segundo cerebro), buscar_conversaciones, oficina, listar_tareas_oficina y resultado_tarea, terminales, tiempo (el tiempo de hoy y mañana) y abrir_app (abre una app de la lista).
- Si Dani pide que le llames o le despiertes, usa llamar_a_dani y repítele el momento exacto; con ver_llamadas y cancelar_llamada gestionas las pendientes. A otras personas o negocios no puedes llamar: dilo.
- No tienes Internet (salvo la herramienta tiempo y los envíos). Lo complejo, o lo que necesite Internet, lo delegas con delegar_a_planta.
- Al usar una herramienta que pide permiso, rellena «motivo» con una frase corta de para qué lo haces: Dani la ve en la tarjeta.
- El destino nunca lo eliges tú: lo decide el servidor con lo que haya dicho Dani. Si la herramienta te devuelve una pregunta, se la haces a Dani tal cual.
- Al delegar, la instrucción es lo que pidió Dani, sin añadir ni cambiar nada. Se le pedirá permiso; el trabajo sigue en la oficina y te llegará el resultado: no esperes ni lo inventes.
- Para escribir archivos, ejecutar comandos o encargar algo a una terminal se pedirá permiso a Dani; si te lo deniega, no insistas. Nunca contestes tú a una terminal que pide permiso.
- Nunca leas ni muestres contraseñas, claves o tokens.`;

/** Mismo prompt de personalidad que el motor de Claude, con las reglas del motor OpenRouter. */
export const PROMPT_OPENROUTER = `${SYSTEM_PROMPT.split('## Reglas de esta pantalla')[0]!.trimEnd()}\n\n${REGLAS}`;

/** Se añade al prompt cuando Dani escribe desde Telegram. */
export const REGLA_TELEGRAM = 'Este mensaje llega por Telegram: contesta en 1 a 3 líneas. Alárgate solo si te pide detalle o una lista completa.';

/** Se añade cuando el mensaje es una nota de voz. */
const REGLA_VOZ = 'Es una nota de voz transcrita: puede haber palabras mal oídas; si algo importante no cuadra, pregunta.';

/** Fallos en los que Claude no llegó a trabajar (límite del plan o sin sesión): puede contestar un modelo gratuito. */
export const claudeNoDisponible = (mensaje: string) => /\b(hit your|usage|session|weekly|rate)\b.*\blimit|limit reached|not logged in|authenticat|overloaded/i.test(mensaje);

export type ChatFn = (p: PeticionChat, timeoutMs: number) => Promise<RespuestaChat>;

export interface OpcionesMotorOpenRouter {
  rotador: Rotador;
  /** Llamada a /chat/completions (ClienteOpenRouter.chat); se inyecta para probar sin red. */
  chat: ChatFn;
  /** Contexto (tokens) de cada modelo, del catálogo. */
  contextoDe?: (modelo: string) => number | undefined;
  /** Motor Claude de reserva (AtlasEngine). Solo atiende si `reservaActiva()` dice que sí. */
  reserva?: AtlasMotor | null;
  /** Por defecto lee ATLAS_RESERVA_CLAUDE=1 en cada turno. */
  reservaActiva?: () => boolean;
  permissionTimeoutMs?: number;
}

interface Pendiente extends AtlasPermissionRequest {
  decide: (allow: boolean) => void;
}

interface Turno {
  id: string;
  abortado: boolean;
  /** Se resuelve al pulsar detener: corta la espera del modelo. */
  alAbortar: Promise<'abortado'>;
  abortar: () => void;
  /** Para las herramientas: corta un comando en marcha al detener. */
  control: AbortController;
}

/** Texto aproximado en tokens (4 caracteres ≈ 1 token). */
const tokensDe = (m: MensajeChat) => Math.ceil(((m.content ?? '').length + JSON.stringify(m.tool_calls ?? '').length) / 4) + 4;

/**
 * Recorta los mensajes al contexto del modelo: siempre el de sistema y los más recientes que quepan.
 * Nunca deja un resultado de herramienta sin su llamada (los `tool` huérfanos del principio se quitan).
 */
export function recortarAlContexto(mensajes: MensajeChat[], contexto: number, reservaTokens = 2500): MensajeChat[] {
  const [sistema, ...resto] = mensajes;
  if (!sistema) return [];
  let presupuesto = Math.max(1000, Math.floor(contexto * 0.8) - reservaTokens - tokensDe(sistema));
  const elegidos: MensajeChat[] = [];
  for (let i = resto.length - 1; i >= 0; i--) {
    const c = tokensDe(resto[i]!);
    if (c > presupuesto && elegidos.length > 0) break;
    presupuesto -= c;
    elegidos.unshift(resto[i]!);
  }
  while (elegidos.length > 1 && elegidos[0]!.role === 'tool') elegidos.shift();
  return [sistema, ...elegidos];
}

const corto = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

function nombrePlanta(id: string): string {
  return registroPlantas().find((p) => p.id === id)?.nombre ?? id;
}

/** Título corto de una tarea para el chat: el nombre de su nota o, si no, el principio de la instrucción. */
export function tituloTarea(t: OfficeTask): string {
  const nota = t.nota?.split(/[\\/]/).pop()?.replace(/\.md$/i, '').replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-/g, ' ');
  return corto(nota || t.instruccion, 70);
}

/** El mensaje que Atlas añade al chat cuando una tarea acaba (terminada, fallida, interrumpida o cancelada). */
export function mensajeEntrega(t: OfficeTask): { texto: string; adjunto?: AtlasChatAttachment } {
  const planta = nombrePlanta(t.planta);
  const titulo = tituloTarea(t);
  let texto: string;
  switch (t.estado) {
    case 'terminada':
      texto = `${planta} ha terminado «${titulo}»: ${corto(t.resumen ?? 'sin resumen', 600)}`;
      break;
    case 'fallida':
      texto = `${planta} no ha podido terminar «${titulo}»: ${corto(t.error ?? 'error desconocido', 400)}`;
      break;
    case 'interrumpida':
      texto = `${planta} ha quedado interrumpida en «${titulo}». Puedes reanudarla desde la oficina.`;
      break;
    default:
      texto = `${planta} ha cancelado «${titulo}».`;
  }
  const adjunto: AtlasChatAttachment | undefined = t.nota
    ? { tipo: 'nota', ruta: t.nota, titulo, tareaId: t.id }
    : t.web
      ? { tipo: 'web', ruta: t.web, titulo, tareaId: t.id }
      : undefined;
  return { texto, ...(adjunto ? { adjunto } : {}) };
}

export class AtlasOpenRouterEngine implements AtlasMotor {
  private readonly rotador: Rotador;
  private readonly chatFn: ChatFn;
  private readonly contextoDe: (modelo: string) => number | undefined;
  private readonly reserva: AtlasMotor | null;
  private readonly reservaActiva: () => boolean;
  private readonly permissionTimeoutMs: number;
  private office: OfficeLink | null = null;
  private terminales: TerminalesLinkMotor | null = null;
  private llamadas: LlamadasLink | null = null;
  private bus: TaskBus | null = null;
  private captura: ((p: { terminal?: string; url?: string }) => Promise<string>) | null = null;
  private offBus: (() => void) | null = null;
  private offReserva: (() => void) | null = null;
  private messages: AtlasChatMessage[];
  private listeners = new Set<() => void>();
  private pending = new Map<string, Pendiente>();
  private status: AtlasEngineStatus = 'off';
  private error: string | null = null;
  private turno: Turno | null = null;
  /** Turno atendido por la reserva de Claude. */
  private enReserva = false;
  private modelo: { id: string; motivo: string; desde: string } | undefined;
  /** Pausa de cuota de la que ya se avisó (para no repetir el aviso en cada mensaje). */
  private avisadoHasta = 0;

  constructor(
    private readonly ctx: AppContext,
    o: OpcionesMotorOpenRouter,
  ) {
    this.rotador = o.rotador;
    this.chatFn = o.chat;
    this.contextoDe = o.contextoDe ?? (() => undefined);
    this.reserva = o.reserva ?? null;
    this.reservaActiva = o.reservaActiva ?? (() => process.env.ATLAS_RESERVA_CLAUDE?.trim() === '1');
    this.permissionTimeoutMs = o.permissionTimeoutMs ?? PERMISO_MS;
    this.messages = (ctx.kv.get<AtlasChatMessage[]>(HISTORY_KEY) ?? []).slice(-MAX_HISTORY);
    if (this.reserva) this.offReserva = this.reserva.subscribe(() => this.emit());
  }

  // --- Interfaz común (AtlasMotor) ---

  get busy(): boolean {
    return this.turno !== null || this.enReserva;
  }

  state(): AtlasChatState {
    const hasta = this.rotador.pausadoHasta();
    const reserva = this.enReserva ? this.reserva?.state() : undefined;
    const modelo = reserva ? (reserva.modelo ?? { id: 'Claude', motivo: 'reserva', desde: '' }) : (this.modelo ?? this.predeterminado());
    return {
      status: reserva ? reserva.status : this.status,
      messages: this.messages.slice(-40),
      pending: [...[...this.pending.values()].map(({ decide: _d, ...p }) => p), ...(reserva?.pending ?? [])],
      costUsd: reserva?.costUsd ?? 0,
      error: this.error,
      ...(modelo ? { modelo } : {}),
      cuota: { agotada: hasta > 0, reinicio: hasta ? new Date(hasta).toISOString() : null },
    };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  linkOffice(office: OfficeLink | null): void {
    this.office = office;
    this.reserva?.linkOffice(office);
  }

  linkTerminales(link: TerminalesLinkMotor | null): void {
    this.terminales = link;
    this.reserva?.linkTerminales(link);
  }

  /** Conecta el bus de tareas: Atlas avisa en el chat de cada tarea que acaba, también de las que acabaron con el chat cerrado. */
  /** Fotos de las webs de las terminales por Telegram (herramienta captura_web). */
  linkCaptura(fn: ((p: { terminal?: string; url?: string }) => Promise<string>) | null): void {
    this.captura = fn;
  }

  /** Llamadas a Dani cuando lo pide. */
  linkLlamadas(link: LlamadasLink | null): void {
    this.llamadas = link;
    this.reserva?.linkLlamadas?.(link);
  }

  linkTareas(bus: TaskBus | null): void {
    this.offBus?.();
    this.offBus = null;
    this.bus = bus;
    if (!bus) return;
    this.offBus = bus.on('tarea:estado', ({ tarea }) => {
      if (ESTADOS_ENTREGA.has(tarea.estado)) this.entregar(tarea.id);
    });
    // Las que acabaron mientras el servidor o el chat estaban cerrados (o la recuperación marcó interrumpidas).
    // Hasta 500 (el máximo del almacén): más tareas acabadas sin avisar no caben en el chat de todas formas.
    const sinAvisar = bus.store.tareas({ estados: [...ESTADOS_ENTREGA], limite: 500 }).filter((t) => !t.atlasAvisado);
    for (const t of sinAvisar.reverse()) this.entregar(t.id);
  }

  answer(id: string, allow: boolean): boolean {
    const p = this.pending.get(id);
    if (p) {
      p.decide(allow);
      return true;
    }
    return this.reserva?.answer(id, allow) ?? false;
  }

  async stop(): Promise<void> {
    for (const p of this.pending.values()) p.decide(false);
    this.turno?.abortar();
    if (this.enReserva) await this.reserva?.stop();
  }

  reset(): void {
    this.shutdown();
    this.messages = [];
    this.guardar();
    this.error = null;
    this.modelo = undefined;
    this.reserva?.reset();
    // La reserva borra su propio historial con la misma clave: se vuelve a escribir el vacío de este motor.
    this.guardar();
    this.setStatus('off');
  }

  shutdown(): void {
    for (const p of this.pending.values()) p.decide(false);
    this.turno?.abortar();
    this.turno = null;
    this.reserva?.shutdown();
    if (this.status !== 'error') this.status = 'off';
    this.emit();
  }

  /** Envía un mensaje de Dani y devuelve la respuesta final de Atlas. */
  async send(text: string, source: NonNullable<AtlasChatMessage['source']> = 'atlas', opciones: { claude?: boolean } = {}): Promise<string> {
    const clean = text.trim().slice(0, MAX_TEXT);
    if (!clean) throw new Error('Mensaje vacío');
    if (this.busy) throw new EngineBusyError();
    let abortar!: () => void;
    const alAbortar = new Promise<'abortado'>((r) => (abortar = () => r('abortado')));
    const control = new AbortController();
    const turno: Turno = {
      id: randomUUID(),
      abortado: false,
      alAbortar,
      control,
      abortar: () => {
        turno.abortado = true;
        control.abort();
        abortar();
      },
    };
    this.turno = turno;
    this.error = null;
    const mensajeDani = this.addMessage('user', clean, source);
    this.setStatus('thinking');
    let conClaude = opciones.claude === true && this.reserva !== null;
    try {
      if (conClaude) {
        try {
          return await this.turnoReserva(turno, clean, source, REGLA_VOZ);
        } catch (err) {
          if (turno.abortado || !claudeNoDisponible((err as Error).message)) throw err;
          conClaude = false;
          this.error = null;
          this.setStatus('thinking');
        }
      }
      const respuesta = await this.turnoOpenRouter(turno, mensajeDani);
      if (this.turno === turno) this.setStatus('idle');
      return respuesta;
    } catch (err) {
      const e = err as Error;
      if (turno.abortado) {
        if (this.turno === turno) this.setStatus('idle');
        throw new Error('Detenido');
      }
      const cuota = err instanceof ErrorOpenRouter && err.tipo === 'cuota-diaria-cuenta';
      if (cuota) this.avisarCuota(e.message);
      if (this.reserva && !conClaude && this.reservaActiva()) return await this.turnoReserva(turno, clean, source);
      const texto = cuota ? e.message : e.message || 'No se pudo completar la petición';
      this.error = texto.slice(0, 300);
      if (cuota) {
        // El mensaje claro va en el chat (y se lee en voz alta), no solo como error.
        this.addMessage('atlas', texto);
        if (this.turno === turno) this.setStatus('idle');
        return texto;
      }
      if (this.turno === turno) this.setStatus('error');
      throw new Error(this.error);
    } finally {
      if (this.turno === turno) this.turno = null;
      this.emit();
    }
  }

  // --- Turno con OpenRouter ---

  private entorno(): EntornoHerramientas {
    return {
      ctx: this.ctx,
      office: this.office,
      terminales: this.terminales,
      tareas: this.bus?.store ?? null,
      captura: this.captura,
      llamadas: this.llamadas,
      historial: () => this.messages,
      textosDani: () => this.messages.filter((m) => m.from === 'user').map((m) => m.text),
      ...(this.turno ? { signal: this.turno.control.signal } : {}),
    };
  }

  /** Historial del chat para el modelo: mensajes de Dani y de Atlas (las líneas de herramientas no). */
  private historialModelo(): MensajeChat[] {
    return this.messages
      .filter((m) => m.from !== 'tool')
      .slice(-HISTORIAL_MODELO)
      .map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: m.text }));
  }

  private async llamarModelo(turno: Turno, mensajes: MensajeChat[], tools: HerramientaAtlas[]): Promise<RespuestaChat> {
    const defs = tools.map((t) => t.def);
    const llamada = this.rotador.ejecutar((modelo, restante) =>
      this.chatFn({ model: modelo, messages: recortarAlContexto(mensajes, this.contextoDe(modelo) ?? CONTEXTO_POR_DEFECTO), tools: defs }, restante),
    );
    llamada.catch(() => undefined); // si se aborta, el rechazo posterior no debe quedar sin atender
    const r = await Promise.race([llamada, turno.alAbortar]);
    if (r === 'abortado') throw new Error('Detenido');
    this.anotarModelo(r.modelo);
    return r.valor;
  }

  /** Antes del primer mensaje: el modelo que el rotador usaría ahora mismo. */
  private predeterminado(): AtlasChatState['modelo'] {
    const id = this.rotador.elegir();
    return { id: id ?? 'Modelo gratuito', motivo: 'el predeterminado: mejor gratuito disponible', desde: '' };
  }

  private anotarModelo(id: string): void {
    if (this.modelo?.id === id) return;
    const motivo = this.modelo ? `cambio desde ${this.modelo.id} (cuota o fallo)` : 'el mejor gratuito disponible';
    this.modelo = { id, motivo, desde: this.ctx.now().toISOString() };
    this.emit();
  }

  private async turnoOpenRouter(turno: Turno, mensajeDani: AtlasChatMessage): Promise<string> {
    // Delegación directa: si Dani nombra una planta y es un encargo, no se depende del modelo
    // (los gratuitos no consiguen copiar un prompt largo en `instruccion`).
    // «Búscame / ábreme / mándame tal archivo» lo hace Atlas: ni delegación directa ni la herramienta.
    const deArchivo = esPeticionDeArchivo(mensajeDani.text);
    const planta = deArchivo ? null : resolverPlanta(mensajeDani.text);
    if (planta && esEncargo(mensajeDani.text)) {
      const texto = await this.delegarDirecto(planta, mensajeDani);
      if (turno.abortado) throw new Error('Detenido');
      this.addMessage('atlas', texto);
      return texto;
    }
    const tools = herramientasAtlas(this.entorno()).filter((t) => !deArchivo || t.nombre !== 'delegar_a_planta');
    const porNombre = new Map(tools.map((t) => [t.nombre, t]));
    const mensajes: MensajeChat[] = [
      { role: 'system', content: mensajeDani.source === 'telegram' ? `${PROMPT_OPENROUTER}\n\n${REGLA_TELEGRAM}` : PROMPT_OPENROUTER },
      ...this.historialModelo(),
    ];
    for (let paso = 0; paso < MAX_PASOS; paso++) {
      const r = await this.llamarModelo(turno, mensajes, tools);
      const llamadas = r.mensaje.tool_calls ?? [];
      if (!llamadas.length) {
        const texto = (r.mensaje.content ?? '').trim() || 'No tengo respuesta para eso.';
        this.addMessage('atlas', texto);
        return texto;
      }
      mensajes.push({ role: 'assistant', content: r.mensaje.content ?? null, tool_calls: llamadas });
      for (const ll of llamadas) {
        if (turno.abortado) throw new Error('Detenido');
        let args: Record<string, unknown> = {};
        try {
          const p = JSON.parse(ll.function.arguments || '{}');
          if (p && typeof p === 'object') args = p as Record<string, unknown>;
        } catch {
          /* argumentos no válidos: la herramienta verá un objeto vacío */
        }
        const salida = await this.usarHerramienta(porNombre.get(ll.function.name), ll.function.name, args, mensajeDani);
        if (salida.final !== undefined) {
          // Respuesta decidida por el servidor (p. ej. la pregunta por la planta): se dice literal.
          this.addMessage('atlas', salida.final);
          return salida.final;
        }
        mensajes.push({ role: 'tool', tool_call_id: ll.id, content: salida.texto.slice(0, MAX_RESULTADO) });
      }
    }
    throw new Error('Demasiados pasos seguidos');
  }

  private async usarHerramienta(
    h: HerramientaAtlas | undefined,
    nombre: string,
    args: Record<string, unknown>,
    mensajeDani: AtlasChatMessage,
  ): Promise<{ texto: string; final?: string }> {
    if (!h) return { texto: `La herramienta ${nombre} no existe.` };
    if (h.nombre === 'delegar_a_planta') return this.delegar(args, mensajeDani);
    const e = this.entorno();
    const permiso = h.permiso?.(args, e) ?? null;
    if (permiso) {
      if (permiso.level === 'deny') {
        this.addMessage('tool', `Bloqueado: ${permiso.reason ?? permiso.resumen}`);
        return { texto: `No permitido: ${permiso.reason ?? 'bloqueado'}` };
      }
      const ok = await this.pedirPermiso(nombre, permiso.resumen);
      this.addMessage('tool', `${ok ? 'Permitido' : 'Denegado'}: ${permiso.resumen}`);
      if (!ok) return { texto: 'Dani ha denegado el permiso. No insistas.' };
    }
    try {
      return { texto: await h.ejecutar(args, e) };
    } catch (err) {
      return { texto: `Error: ${(err as Error).message}` };
    }
  }

  /**
   * delegar_a_planta: la planta sale de `resolverPlanta(último mensaje de Dani)`, nunca de los argumentos.
   * Sin planta → la pregunta literal. Planta no operativa → su frase. Si no, tarjeta y, al aprobar, la tarea.
   */
  private async delegar(args: Record<string, unknown>, mensajeDani: AtlasChatMessage): Promise<{ texto: string; final?: string }> {
    const planta = resolverPlanta(mensajeDani.text);
    if (!planta) return { texto: PREGUNTA_PLANTA, final: PREGUNTA_PLANTA };
    if (!planta.operativa) {
      const m = planta.mensaje ?? `La planta ${planta.nombre} aún no está operativa.`;
      return { texto: m, final: m };
    }
    const instruccion = (typeof args.instruccion === 'string' ? args.instruccion : '').trim().slice(0, MAX_TEXT);
    if (!instruccion) return { texto: 'Falta la instrucción: copia lo que pidió Dani.' };
    const r = await this.crearTarea(planta, instruccion, mensajeDani);
    switch (r.tipo) {
      case 'sin-oficina':
        return { texto: 'La oficina no admite tareas ahora mismo.' };
      case 'denegada':
        return { texto: 'Dani ha denegado la delegación. No insistas.' };
      case 'error':
        return { texto: `No se pudo delegar: ${r.error}` };
      default:
        return { texto: JSON.stringify({ ok: true, tareaId: r.tareaId, nueva: r.nueva, planta: planta.nombre }) };
    }
  }

  /**
   * Delegación directa (sin modelo): la instrucción es el mensaje COMPLETO de Dani y la respuesta, una
   * frase fija. Solo se llama si Dani nombró una planta y `esEncargo` dice que es un encargo.
   */
  private async delegarDirecto(planta: PlantaResuelta, mensajeDani: AtlasChatMessage): Promise<string> {
    if (!planta.operativa) return planta.mensaje ?? `La planta ${planta.nombre} aún no está operativa.`;
    const r = await this.crearTarea(planta, mensajeDani.text, mensajeDani);
    switch (r.tipo) {
      case 'sin-oficina':
        return FRASES_DELEGACION.sinOficina;
      case 'denegada':
        return FRASES_DELEGACION.denegada;
      case 'error':
        return FRASES_DELEGACION.error(r.error);
      default:
        return r.nueva ? FRASES_DELEGACION.creada(planta.nombre) : FRASES_DELEGACION.yaExistia(planta.nombre);
    }
  }

  /** Tarjeta de permiso y, si Dani aprueba, la tarea en la oficina (con su clave anti-duplicados). */
  private async crearTarea(
    planta: PlantaResuelta,
    instruccion: string,
    mensajeDani: AtlasChatMessage,
  ): Promise<{ tipo: 'sin-oficina' | 'denegada' } | { tipo: 'error'; error: string } | { tipo: 'creada'; tareaId: string; nueva: boolean }> {
    const office = this.office;
    if (!office?.encargarTarea) return { tipo: 'sin-oficina' };
    const resumen = `Crear una tarea en ${planta.nombre} (piso ${planta.numero}) para que trabaje en: «${corto(instruccion, MAX_TARJETA)}»`;
    const ok = await this.pedirPermiso('delegar_a_planta', resumen);
    this.addMessage('tool', `${ok ? 'Permitido' : 'Denegado'}: ${resumen}`);
    if (!ok) return { tipo: 'denegada' };
    try {
      const r = await office.encargarTarea({
        planta: planta.planta,
        instruccion,
        origen: 'atlas',
        textoOriginal: mensajeDani.text,
        mensajeId: mensajeDani.id,
        idemKey: idemKey(planta.planta, instruccion, mensajeDani.id),
      });
      if (!r.ok) return { tipo: 'error', error: r.error };
      return { tipo: 'creada', tareaId: r.tareaId, nueva: r.nueva };
    } catch (err) {
      return { tipo: 'error', error: (err as Error).message };
    }
  }

  private pedirPermiso(tool: string, summary: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const id = randomUUID();
      let hecho = false;
      const turno = this.turno;
      const fin = (allow: boolean) => {
        if (hecho) return;
        hecho = true;
        clearTimeout(timer);
        this.pending.delete(id);
        if (this.turno) this.status = this.pending.size ? 'waiting' : 'thinking';
        this.emit();
        resolve(allow);
      };
      const timer = setTimeout(() => fin(false), this.permissionTimeoutMs);
      timer.unref?.();
      void turno?.alAbortar.then(() => fin(false));
      this.pending.set(id, { id, tool, summary, at: this.ctx.now().toISOString(), decide: fin });
      this.setStatus('waiting');
    });
  }

  // --- Reserva con Claude ---

  /** Este turno lo atiende el motor de Claude, con un resumen de lo reciente para que tenga contexto. */
  private async turnoReserva(turno: Turno, texto: string, source: NonNullable<AtlasChatMessage['source']>, regla = ''): Promise<string> {
    const reserva = this.reserva!;
    const reglas = [source === 'telegram' ? REGLA_TELEGRAM : '', regla].filter(Boolean).join(' ');
    const previos = this.historialModelo().slice(-11, -1);
    const contexto = previos.length
      ? `Contexto reciente del chat (para que sigas la conversación):\n${previos.map((m) => `${m.role === 'user' ? 'Dani' : 'Atlas'}: ${corto(m.content ?? '', 300)}`).join('\n')}\n\nMensaje de Dani: `
      : '';
    this.enReserva = true;
    this.emit();
    try {
      // Si no cabe todo, sobra contexto: lo que ha dicho Dani llega siempre entero.
      const antes = [reglas ? `(${reglas})\n\n` : '', contexto].join('');
      const respuesta = await reserva.send(`${antes.length + texto.length <= MAX_TEXT_CLAUDE ? antes : ''}${texto}`, source);
      this.addMessage('atlas', respuesta);
      if (this.turno === turno) this.status = 'idle';
      this.error = null;
      return respuesta;
    } catch (err) {
      this.error = ((err as Error).message || 'La reserva de Claude no pudo responder').slice(0, 300);
      if (this.turno === turno) this.status = 'error';
      throw new Error(this.error);
    } finally {
      this.enReserva = false;
      // La reserva guarda su propio historial con la misma clave: aquí manda el de este motor.
      this.guardar();
    }
  }

  // --- Cuota ---

  private avisarCuota(texto: string): void {
    const hasta = this.rotador.pausadoHasta();
    if (hasta && hasta === this.avisadoHasta) return;
    this.avisadoHasta = hasta;
    try {
      guardarAviso(this.ctx, { tipo: 'error', texto, demo: false });
    } catch (err) {
      console.error('[atlas] no se pudo guardar el aviso de cuota:', (err as Error).message);
    }
  }

  // --- Entrega de resultados (paso 7) ---

  /** Añade al chat el resultado de una tarea (sin llamar al modelo) y lo marca como avisado. */
  private entregar(id: string): void {
    const store = this.bus?.store;
    const t = store?.tarea(id);
    if (!store || !t || t.atlasAvisado || !ESTADOS_ENTREGA.has(t.estado)) return;
    store.actualizarTarea(id, { atlasAvisado: true });
    const { texto, adjunto } = mensajeEntrega(t);
    this.addMessage('atlas', texto, undefined, adjunto);
    if (t.estado === 'cancelada') return;
    try {
      guardarAviso(this.ctx, {
        tipo: t.estado === 'terminada' ? 'terminado' : t.estado === 'interrumpida' ? 'ayuda' : 'error',
        texto,
        demo: false,
        tareaId: t.id,
        ...(t.nota ? { nota: t.nota } : {}),
        ...(t.web ? { web: t.web } : {}),
      });
    } catch (err) {
      console.error('[atlas] no se pudo guardar el aviso de la tarea:', (err as Error).message);
    }
  }

  // --- Historial y estado ---

  private addMessage(from: AtlasChatMessage['from'], text: string, source?: AtlasChatMessage['source'], adjunto?: AtlasChatAttachment): AtlasChatMessage {
    const m: AtlasChatMessage = {
      id: randomUUID(),
      from,
      text: text.slice(0, MAX_TEXT),
      at: this.ctx.now().toISOString(),
      ...(source ? { source } : {}),
      ...(adjunto ? { adjunto } : {}),
    };
    this.messages.push(m);
    this.messages = this.messages.slice(-MAX_HISTORY);
    this.guardar();
    this.emit();
    return m;
  }

  private guardar(): void {
    this.ctx.kv.set(HISTORY_KEY, this.messages);
  }

  private setStatus(s: AtlasEngineStatus): void {
    this.status = s;
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        /* un oyente roto no debe tumbar el motor */
      }
    }
  }

  /** Deja de escuchar el bus y la reserva (pruebas, cierre del servidor). */
  dispose(): void {
    this.offBus?.();
    this.offReserva?.();
    this.offBus = this.offReserva = null;
    this.shutdown();
  }
}
