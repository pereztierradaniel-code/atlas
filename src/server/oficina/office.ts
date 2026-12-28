// La oficina: una sesión de Claude por piso. Por dentro es Claude Code tal cual; solo cambia lo visual.
// - Modo ligero (piso «apagado»): chat barato como el de Atlas, sin CLAUDE.md, plugins ni hooks.
// - Modo completo: al pedir una skill del piso (ideas-negocio, roast-room, founder) se reinicia el
//   proceso con toda la configuración de Dani y reanuda la MISMA conversación.
// - Permisos «igual que la app»: manda settings.json de Dani; lo que no esté permitido allí sale como
//   tarjeta en el chat. Secretos y comandos destructivos se bloquean siempre.

import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AtlasChatMessage, AtlasPermissionRequest } from '@shared/atlas';
import type { DatosCanal } from '../business/redes';
import { NIVELES_PERMISO, type FloorActivity, type FloorMode, type NivelPermiso, type OfficeFloorState, type OfficeReport, type OfficeState, type OfficeTask, type OfficeTaskOrigin, type OfficeTaskStatus } from '@shared/oficina';
import { pasaEnMedio } from './nivel-permiso';
import type { AppContext } from '../context';
import { ClaudeSession, ENGINE_TOOLS, type EngineOptions, type SessionProfile } from '../engine/engine';
import type { PermissionDecision } from '../engine/permissions';
import { resolveAtlasBot } from '../telegram/send';
import { FloorActivityMachine } from './activity';
import { ActividadEquipo } from './actividad-equipo';
import { listarInformes } from './archivo';
import { DemoPlayer, readRecording, Recorder, sampleIdeasNegocio, type RecordedStep } from './demo';
import { textoEspecialistas } from './equipo/especialistas';
import { partirEncargo, PROMPT_COORDINADOR, servidorCoordinador } from './equipo/coordinador';
import { CorredorClaude, CorredorOpenRouter, elegirCorredor, type Corredor, type FuenteOpenRouter } from './equipo/corredores';
import { configEjecutor, Ejecutor, Semaforo } from './equipo/ejecutor';
import type { EsGratuitoFn } from './equipo/plan';
import { mensajeNoDisponible, modeloCoincide, modeloCoordinador, pareceModeloNoDisponible } from './equipo/verificar-modelo';
import { forRecording, toOfficeEvent } from './events';
import { defaultFloors, isFullModeRequest, type FloorConfig } from './floors';
import { MARCA_ESPERA, MARCA_FIN, informeDesde, marcaFinal, pideRespuesta, sinMarca } from './skill-tarea';
import type { ToolUseLite } from './events';
import { coordinadorOcupado } from './ocupado';
import { TaskStore } from './tareas/almacen';
import { TaskBus } from './tareas/bus';
import { mensajeSoloChat } from '../atlas-motor/delegacion';

const LIGHT_PROMPT = `Eres el coordinador de la oficina de Dani, en el piso «{piso}» (proyecto {piso}).
Ahora el piso está en reposo: responde en español, breve y claro, sin tablas.
Puedes leer los archivos del proyecto (informes anteriores, notas) para contestar.
Si Dani quiere poner al equipo a trabajar, dile que escriba /ideas-negocio <ámbito> (o /roast-room, /founder:validate-idea).
Nunca leas ni muestres contraseñas, claves o tokens. Si preparas un informe, guarda SIEMPRE una copia final en la carpeta del piso, en \`informes/AAAA-MM-DD Título.md\` (y su web, si la haces, en \`informes/AAAA-MM-DD Título.html\`, mismo nombre): así queda en el archivador.`;

/** Añadido para el estudio de vídeo: aquí no hay skills de investigación, y aprobar es solo de Dani en el dashboard. */
const ESTUDIO_PROMPT = `Eres la dirección del piso «{piso}» de la oficina de Dani: la fábrica de vídeos cortos hechos con IA (carpeta videos-redes).
Responde en español, breve y claro, sin tablas. Cuenta cómo van los vídeos leyendo \`datos/canal.json\` y, si hace falta, \`docs/datos.md\` y \`datos/registro/\`.
El trabajo lo lanza el vigilante de esa carpeta. No cambies \`datos/canal.json\`, no apruebes, no publiques y no lances vídeos: Dani aprueba en la sección Vídeos del dashboard de negocios. Si pide un cambio, dile en qué pantalla se hace.
Nunca leas ni muestres contraseñas, claves o tokens.`;

const FULL_APPEND = `Estás dentro de la Oficina de Atlas: Dani te ve como el coordinador del piso «{piso}» y a tus subagentes como personitas que se mueven por la oficina. Trabaja exactamente igual que siempre: mismas skills, mismos pasos y mismos permisos. No lances skills founder ni otras de pago sin preguntarle antes. Si preparas un informe, guarda SIEMPRE una copia final en la carpeta del piso, en \`informes/AAAA-MM-DD Título.md\` (y su web, si la haces, en \`informes/AAAA-MM-DD Título.html\`, mismo nombre): así queda en el archivador. Cuando ejecutes una skill, acaba CADA respuesta con una línea que sea exactamente ${MARCA_ESPERA} si no puedes seguir sin que Dani conteste, o ${MARCA_FIN} si ya has entregado el resultado (aunque le ofrezcas algo más).`;

/** Actividad real de un piso que trabaja por su cuenta (el estudio de vídeo). */
export interface FuenteActividad {
  actividad(): FloorActivity;
  alCambiar(fn: () => void): void;
  parar(): void;
  /** Cifras del canal de vídeos, si el piso lleva uno (barra derecha de businessOS). */
  canalDe?(hoy: string, tz: string): DatosCanal;
}

export interface OfficeOptions extends EngineOptions {
  floors?: FloorConfig[];
  /** Carpeta donde grabar los eventos (null = no grabar). Por defecto, solo con OFICINA_GRABAR=1. */
  recordDir?: string | null;
  /** Bus de tareas compartido (app.ts). Si no se da, la oficina crea el suyo sobre la misma base de datos. */
  bus?: TaskBus;
  /** Corredores de subagentes (pruebas). Por defecto: Claude con el Agent SDK y OpenRouter con `openrouter`. */
  corredores?: { claude?: Corredor; openrouter?: Corredor };
  /** Cliente + rotador de OpenRouter para los subagentes gratuitos. null = sin clave (los «or:*» fallan claro). */
  openrouter?: FuenteOpenRouter | null;
  esGratuito?: EsGratuitoFn;
  /** Pisos cuya actividad viene de fuera (no de su chat): id del piso → quién la cuenta. */
  fuentes?: Record<string, FuenteActividad>;
  /** Semáforo global de subagentes (por defecto OFICINA_MAX_PARALELO = 6). */
  semaforo?: Semaforo;
}

/** Contrato con Atlas (OfficeLink.encargarTarea en engine.ts): crea una tarea delegada a una planta. */
export interface PeticionTarea {
  /** Número, id, nombre o alias de la planta (lo resuelve el servidor). */
  planta: string;
  instruccion: string;
  origen: OfficeTaskOrigin;
  /** Id del mensaje de Dani (o `rutina:fecha`): con la planta y la instrucción forma la clave anti-duplicados. */
  mensajeId: string;
  /** Texto completo de Dani del que salió la instrucción. */
  textoOriginal?: string | null;
  negocio?: string | null;
  topeTokens?: number | null;
  /** Datos extra de las rutinas (T6); aquí no se usan. */
  perfil?: string;
  prioridad?: number;
}

export type ResultadoEncargo =
  | { ok: true; tareaId: string; nueva: boolean; planta: string; estado: OfficeTaskStatus }
  | { ok: false; error: string };

/** Lo que el modo coordinador de un piso necesita de la oficina. */
interface EnlaceCoordinador {
  bus: TaskBus;
  ejecutor: Ejecutor;
  vaultPath: string;
  fecha(): string;
  /** Avisa a la oficina de que el piso ha acabado su tarea (para lanzar la siguiente de la cola). */
  alAcabar(): void;
}

interface FloorRuntime {
  session: FloorSession;
  machine: FloorActivityMachine;
  mode: FloorMode;
  player: DemoPlayer | null;
}

/** Nombre de la tarjeta «¿seguir gastando?»: ningún nivel la contesta solo. */
export const PERMISO_TOPE = 'Tope de tokens';

const FINALES: OfficeTaskStatus[] =['terminada', 'fallida', 'cancelada', 'interrumpida'];

/** Lo que cabe en un mensaje del chat del piso (el motor recorta a 4000): con margen. */
const MAX_PROMPT_TAREA = 3800;
const EXTRACTO_INSTRUCCION = 1500;

/**
 * Primer mensaje del coordinador. Si la instrucción (o el plan anterior) no cabe en un mensaje del chat, va un
 * extracto y el coordinador lee el texto entero con `leer_instruccion`: así no se pierde nada de un encargo largo.
 */
export function textoTarea(t: OfficeTask, reanudar: boolean): string {
  const plan = (t.checkpoint as { plan?: unknown } | null)?.plan;
  const reanudacion =
    'Esta tarea se interrumpió y Dani la ha reanudado. Los agentes que ya terminaron guardan su resultado: si repites lanzar_equipo con el mismo plan (mismos id, instrucción y modelo) se reutilizan sin gastar tokens y solo se relanzan los que faltaban.';
  const cierre = 'Planifica, lanza el equipo con lanzar_equipo, revisa y termina con entregar_resultado.';
  const lineas = [`Tarea delegada por Dani (id ${t.id}). Instrucción original, que debe cumplirse tal cual:`, `«${t.instruccion}»`];
  if (t.textoOriginal && t.textoOriginal !== t.instruccion) lineas.push('', `Mensaje completo de Dani: «${t.textoOriginal}»`);
  if (reanudar) {
    lineas.push('', reanudacion);
    if (plan) lineas.push(`Plan anterior: ${JSON.stringify(plan)}`);
  }
  lineas.push('', cierre);
  const completo = lineas.join('\n');
  if (completo.length <= MAX_PROMPT_TAREA) return completo;

  const corto = [
    `Tarea delegada por Dani (id ${t.id}). La instrucción es larga (${t.instruccion.length} caracteres); este es su comienzo:`,
    `«${t.instruccion.slice(0, EXTRACTO_INSTRUCCION)}…»`,
    '',
    'ANTES de planificar, lee la instrucción completa (y el mensaje original y el plan anterior, si los hay) con la herramienta leer_instruccion (mcp__oficina__leer_instruccion). Debe cumplirse tal cual, entera.',
  ];
  if (reanudar) corto.push('', reanudacion);
  corto.push('', cierre);
  return corto.join('\n');
}

export class FloorSession extends ClaudeSession {
  private mode: FloorMode = 'ligero';
  private readonly modeloPiso: string | undefined;
  private readonly modeloCoord: string;
  private enlace: EnlaceCoordinador | null = null;
  /** Tarea que lleva ahora el piso (modo coordinador, o una skill encargada como tarea). */
  private tareaId: string | null = null;
  /** Error que explica por qué falló la tarea (p. ej. el modelo no está disponible). */
  private errorTarea: string | null = null;
  private usoVisto = new Map<string, number>();
  /** Cuándo empezó la tarea (ms), para saber si la skill ha dejado un informe nuevo. */
  private inicioTarea = 0;

  constructor(
    ctx: AppContext,
    readonly config: FloorConfig & { cwd: string },
    opts: EngineOptions = {},
  ) {
    // El modelo va en cada perfil (el coordinador usa el suyo), no en la sesión: así no lo pisa OFICINA_MODEL.
    const { model, ...resto } = opts;
    super(ctx, { session: `oficina:${config.id}:session`, history: `oficina:${config.id}:chat` }, {
      // Una ideas-negocio dura 30-60 min: Dani puede tardar en ver la tarjeta de permiso.
      permissionTimeoutMs: 30 * 60_000,
      idleMs: 30 * 60_000,
      ...resto,
    });
    this.modeloPiso = model ?? (process.env.OFICINA_MODEL || undefined);
    this.modeloCoord = modeloCoordinador();
    this.onSdkMessage((msg) => this.vigilar(msg));
  }

  get currentMode(): FloorMode {
    return this.mode;
  }

  /** Tarea en curso del piso (id) o null. */
  get tareaActual(): string | null {
    return this.tareaId;
  }

  /** Conecta el modo coordinador (lo hace la oficina al crear el piso). */
  conectarCoordinador(enlace: EnlaceCoordinador): void {
    this.enlace = enlace;
  }

  /**
   * Con el bot de Atlas, los permisos de los pisos los manda el servidor con botones: el gancho
   * telegram-permiso.mjs no debe adelantarse (preguntaría por otro bot o en una ventana del PC).
   */
  protected profile(): SessionProfile {
    const p = this.perfilPiso();
    return resolveAtlasBot() ? { ...p, env: { PERSONALOS_OFICINA_TELEGRAM: '1' } } : p;
  }

  private perfilPiso(): SessionProfile {
    const piso = this.config.nombre;
    const modelo = this.modeloPiso ? { model: this.modeloPiso } : {};
    if (this.mode === 'coordinador' && this.enlace) {
      const e = this.enlace;
      return {
        cwd: this.config.cwd,
        strict: false,
        base: {
          model: this.modeloCoord,
          // Sin settingSources = usuario + proyecto + local: el coordinador tiene las skills de Dani (P7).
          systemPrompt: { type: 'preset', preset: 'claude_code', append: `${FULL_APPEND.replaceAll('{piso}', piso)}\n\n${PROMPT_COORDINADOR}\n\n${textoEspecialistas(this.config.cwd)}` },
          mcpServers: {
            oficina: servidorCoordinador({
              tarea: () => (this.tareaId ? e.bus.store.tarea(this.tareaId) : null),
              ejecutor: e.ejecutor,
              bus: e.bus,
              vaultPath: e.vaultPath,
              cwdPlanta: this.config.cwd,
              fecha: e.fecha,
            }),
          },
          allowedTools: ['mcp__oficina__leer_instruccion', 'mcp__oficina__lanzar_equipo', 'mcp__oficina__pedir_revision', 'mcp__oficina__entregar_resultado'],
          // Los subagentes los lanza el servidor (ids, estados reales y tope de tokens), no la herramienta nativa.
          disallowedTools: ['Agent', 'Task'],
        },
      };
    }
    if (this.mode === 'completo') {
      return {
        cwd: this.config.cwd,
        strict: false,
        base: {
          ...modelo,
          // Sin settingSources = usuario + proyecto + local, como la app (CLAUDE.md, skills, plugins, hooks).
          systemPrompt: { type: 'preset', preset: 'claude_code', append: FULL_APPEND.replaceAll('{piso}', piso) },
        },
      };
    }
    return {
      cwd: this.config.cwd,
      strict: true,
      base: {
        ...modelo,
        systemPrompt: (this.config.soloChat ? ESTUDIO_PROMPT : LIGHT_PROMPT).replaceAll('{piso}', piso),
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {},
        tools: ENGINE_TOOLS,
        disallowedTools: ['Agent', 'Task', 'Skill'],
      },
    };
  }

  /** Las herramientas propias del coordinador no piden tarjeta: Dani ya aprobó la delegación. */
  protected override classify(name: string, input: Record<string, unknown>, cwd: string, strict: boolean): PermissionDecision {
    if (this.mode === 'coordinador' && name.startsWith('mcp__oficina__')) return { level: 'allow' };
    const d = super.classify(name, input, cwd, strict);
    // El nivel solo toca lo que pediría tarjeta; lo bloqueado (deny) sigue bloqueado.
    if (d.level !== 'ask' || d.critico) return d; // lo delicado lo decide Dani en cualquier nivel
    const nivel = this.nivel;
    if (nivel === 'todo' || (nivel === 'medio' && pasaEnMedio(name, input, [this.config.cwd, this.ctx.config.vaultPath], cwd))) return { level: 'allow' };
    return d;
  }

  /** Nivel de permisos del piso (se guarda en la base de datos). El «Automático» antiguo equivale a «todo». */
  get nivel(): NivelPermiso {
    const guardado = this.ctx.kv.get<NivelPermiso>(`oficina:${this.config.id}:nivel`);
    if (guardado && NIVELES_PERMISO.includes(guardado)) return guardado;
    return this.ctx.kv.get<boolean>(`oficina:${this.config.id}:auto`) === true ? 'todo' : 'preguntar';
  }

  /**
   * El coordinador pregunta si seguir al llegar al tope de tokens. Mientras tanto no se lanzan agentes nuevos;
   * los que ya corren acaban. Un «no» (o 8 h sin contestar) para la tarea.
   */
  async preguntarTope(tareaId: string, tokens: number, tope: number, extra: number, signal: AbortSignal): Promise<boolean> {
    if (this.tareaId !== tareaId) return false;
    const n = (x: number) => x.toLocaleString('es-ES');
    const frase = `La tarea lleva ${n(tokens)} tokens y ha llegado a su tope (${n(tope)}). ¿Seguir con ${n(extra)} más? Si dices que no, se para; lo ya terminado se guarda.`;
    const ok = await this.preguntar(PERMISO_TOPE, frase, { signal, timeoutMs: 8 * 3_600_000 });
    if (!ok && !signal.aborted && this.tareaId === tareaId) this.fallarTarea(`Parada en el tope de tokens de la tarea (${n(tokens)} de ${n(tope)}). Puedes reanudarla.`);
    return ok;
  }

  /** Enciende o apaga el modo automático. Al encenderlo se aprueban también las tarjetas ya pendientes. */
  setNivel(nivel: NivelPermiso): void {
    this.ctx.kv.set(`oficina:${this.config.id}:nivel`, nivel);
    this.ctx.kv.delete(`oficina:${this.config.id}:auto`);
    // «todo» aprueba lo que esperaba, salvo el tope de tokens y las órdenes delicadas: eso lo decide Dani.
    if (nivel === 'todo') for (const p of this.state().pending) if (p.tool !== PERMISO_TOPE && !p.critico) this.answer(p.id, true);
    this.emit();
  }

  override send(text: string, source: NonNullable<AtlasChatMessage['source']> = 'oficina'): Promise<string> {
    if (!this.busy && this.mode === 'ligero' && isFullModeRequest(text, this.config.triggers)) {
      // Cierra el proceso ligero (si lo hay) y arranca el completo reanudando la conversación.
      if (this.running) super.shutdown();
      this.mode = 'completo';
      this.emit();
    }
    // La skill había preguntado algo: lo que Dani escribe en el chat del piso es la respuesta, y la misma tarea sigue.
    const id = this.tareaId;
    if (id && source === 'oficina' && !this.busy && this.esperaRespuesta) {
      this.enlace!.bus.estadoTarea(id, 'ejecutando', {}, 'Dani ha contestado');
      const turno = super.send(text, source);
      turno.then(
        (respuesta) => this.cerrarTarea(id, respuesta, null),
        (err: Error) => this.cerrarTarea(id, null, err),
      );
      return turno;
    }
    return super.send(text, source);
  }

  /** La tarea del piso es una skill que ha preguntado algo y espera a Dani. */
  private get esperaRespuesta(): boolean {
    return this.tareaId !== null && this.enlace?.bus.store.tarea(this.tareaId)?.estado === 'esperando';
  }

  /**
   * Empieza una tarea delegada. Si la instrucción activa una skill del piso, va en modo completo como hasta
   * ahora; si no, en modo coordinador (modelo propio, MCP `oficina`, sesión nueva para no arrastrar contexto).
   */
  iniciarTarea(tarea: OfficeTask, reanudar = false): { ok: true } | { ok: false; error: string } {
    const e = this.enlace;
    if (!e) return { ok: false, error: 'el piso no tiene el modo coordinador conectado' };
    if (this.busy || this.tareaId) return { ok: false, error: `el piso ${this.config.nombre} está ocupado` };
    const skill = isFullModeRequest(tarea.instruccion, this.config.triggers);
    if (this.running) super.shutdown();
    this.mode = skill ? 'completo' : 'coordinador';
    if (!skill) this.ctx.kv.delete(`oficina:${this.config.id}:session`);
    this.tareaId = tarea.id;
    this.errorTarea = null;
    this.usoVisto.clear();
    this.inicioTarea = Date.now();
    e.bus.estadoTarea(tarea.id, 'ejecutando', { modeloCoordinador: skill ? null : this.modeloCoord, error: null }, skill ? 'modo completo (skill)' : `coordinador ${this.modeloCoord}`);
    this.emit();
    const prompt = skill ? tarea.instruccion : textoTarea(tarea, reanudar);
    const fuente: NonNullable<AtlasChatMessage['source']> = tarea.origen === 'atlas' ? 'atlas' : 'oficina';
    super.send(prompt, fuente).then(
      (respuesta) => this.cerrarTarea(tarea.id, respuesta, null),
      (err: Error) => this.cerrarTarea(tarea.id, null, err),
    );
    return { ok: true };
  }

  /** Corta la tarea en curso (cancelación de Dani o tope): para los agentes y al coordinador. */
  async cortarTarea(motivo: string): Promise<void> {
    if (!this.tareaId) return;
    const e = this.enlace;
    e?.ejecutor.cortar(this.tareaId, motivo);
    if (this.busy) return void (await this.stop());
    // Estaba esperando una respuesta: no hay turno que la cierre, así que se suelta el piso aquí.
    e?.ejecutor.olvidarPregunta(this.tareaId);
    this.tareaId = null;
    this.emit();
    e?.alAcabar();
  }

  /** En modo coordinador: comprueba el modelo del init, suma tokens e impone el tope. */
  private vigilar(msg: SDKMessage): void {
    const e = this.enlace;
    const id = this.tareaId;
    if (!e || !id || this.mode !== 'coordinador') return;
    if (msg.type === 'system' && msg.subtype === 'init') {
      if (!modeloCoincide(this.modeloCoord, msg.model)) this.fallarTarea(mensajeNoDisponible(this.modeloCoord));
      return;
    }
    if (msg.type === 'assistant') {
      if ('error' in msg && msg.error && !this.errorTarea) {
        const textos = (msg.message.content as { type: string; text?: string }[]).map((b) => b.text ?? '').join(' ');
        if (msg.error === 'invalid_request' && pareceModeloNoDisponible(textos)) this.fallarTarea(mensajeNoDisponible(this.modeloCoord));
      }
      const m = msg.message as unknown as { id?: string; usage?: Record<string, number> };
      if (!m.id || !m.usage) return;
      const total = (m.usage.input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0) + (m.usage.output_tokens ?? 0);
      const previo = this.usoVisto.get(m.id) ?? 0;
      if (total <= previo) return;
      this.usoVisto.set(m.id, total);
      const acumulado = e.bus.sumarTokens(id, total - previo);
      const motivo = e.ejecutor.vigilarTope(id, acumulado);
      if (motivo) this.fallarTarea(`Se superó el tope de tokens de la tarea (${motivo})`);
    }
  }

  /** Marca la tarea como fallida con un error visible y para al coordinador. */
  private fallarTarea(error: string): void {
    const e = this.enlace;
    const id = this.tareaId;
    if (!e || !id || this.errorTarea) return;
    this.errorTarea = error;
    e.ejecutor.cortar(id, error);
    const t = e.bus.store.tarea(id);
    if (t && !FINALES.includes(t.estado)) e.bus.estadoTarea(id, 'fallida', { error }, error);
    void this.stop();
  }

  private cerrarTarea(id: string, respuesta: string | null, err: Error | null): void {
    const e = this.enlace;
    if (!e || this.tareaId !== id) return;
    const t = e.bus.store.tarea(id);
    if (t && !FINALES.includes(t.estado)) {
      if (this.mode === 'completo' && respuesta !== null) {
        const resumen = sinMarca(respuesta).slice(0, 2000);
        if (marcaFinal(respuesta) ?? (pideRespuesta(respuesta) && !informeDesde(this.config.cwd, this.inicioTarea))) {
          // Solo ha preguntado: la tarea sigue siendo de este piso hasta que Dani conteste en su chat.
          e.bus.estadoTarea(id, 'esperando', { resumen }, 'la skill espera la respuesta de Dani');
          this.emit();
          return;
        }
        // Una skill encargada como tarea: su respuesta final es el resumen.
        e.bus.estadoTarea(id, 'terminada', { resumen }, 'skill terminada');
      } else {
        const msg = err
          ? pareceModeloNoDisponible(err.message)
            ? mensajeNoDisponible(this.modeloCoord)
            : `El coordinador falló: ${err.message}`
          : 'El coordinador terminó sin entregar el resultado';
        e.ejecutor.cortar(id, msg);
        e.bus.estadoTarea(id, 'fallida', { error: (this.errorTarea ?? msg).slice(0, 500) }, msg);
      }
    }
    e.ejecutor.olvidarPregunta(id);
    this.tareaId = null;
    if (this.mode === 'coordinador') {
      // El coordinador ya acabó: el piso vuelve a reposo (el siguiente mensaje arranca en ligero).
      this.mode = 'ligero';
      super.shutdown();
    }
    this.emit();
    e.alAcabar();
  }

  /**
   * Al apagarse (inactividad, cierre del servidor) el piso vuelve a reposo. Una tarea a medias queda
   * `interrumpida` (con «Reanudar»), no fallida.
   */
  override shutdown(): void {
    const esperaba = this.esperaRespuesta;
    this.interrumpir(esperaba ? 'nadie contestó a la pregunta de la skill' : 'el servidor se detuvo');
    this.mode = 'ligero';
    super.shutdown();
    if (esperaba) this.enlace?.alAcabar(); // lo que esperaba en cola ya puede empezar
  }

  override reset(): void {
    this.interrumpir('se reinició el chat del piso');
    this.mode = 'ligero';
    super.reset();
  }

  private interrumpir(motivo: string): void {
    const e = this.enlace;
    const id = this.tareaId;
    if (!e || !id) return;
    this.tareaId = null;
    e.ejecutor.cortar(id, motivo);
    const t = e.bus.store.tarea(id);
    if (t && !FINALES.includes(t.estado)) e.bus.estadoTarea(id, 'interrumpida', { error: motivo }, motivo);
  }
}

export class Office {
  private floors: FloorConfig[];
  private runtimes = new Map<string, FloorRuntime>();
  private listeners = new Set<() => void>();
  private sdkListeners = new Set<(floorId: string, msg: SDKMessage) => void>();
  private recorder: Recorder | null;
  private recordDir: string | null;
  private vaultPath: string;
  /** Actividad del modo coordinador por piso (se crea al conectar el bus de tareas). */
  private equipos = new Map<string, ActividadEquipo>();
  /** Buses ya conectados a las personitas: conectar dos veces el mismo no duplica oyentes. */
  private busesConectados = new Map<TaskBus, () => void>();
  /** Bus de tareas (modo coordinador): app.ts, Atlas y las rutas lo comparten. */
  readonly bus: TaskBus;
  private ejecutores = new Map<string, Ejecutor>();
  private fuentes: Record<string, FuenteActividad> = {};
  /** Oficina apagada: no se empiezan tareas de la cola. */
  private cerrada = false;

  constructor(ctx: AppContext, opts: OfficeOptions = {}) {
    this.vaultPath = ctx.config.vaultPath;
    const { floors = defaultFloors(), recordDir, bus, corredores, openrouter, esGratuito, semaforo, fuentes = {}, ...engineOpts } = opts;
    this.floors = floors;
    this.bus = bus ?? new TaskBus(new TaskStore(ctx.db, () => ctx.now()));
    const semaforoGlobal = semaforo ?? new Semaforo(configEjecutor().maxParalelo);
    const corredor = elegirCorredor(corredores?.claude ?? new CorredorClaude(), corredores?.openrouter ?? new CorredorOpenRouter(openrouter ?? null, { esGratuito }));
    const fecha = () => ctx.now().toLocaleDateString('sv-SE', { timeZone: ctx.timeZone() });
    const dir =
      recordDir !== undefined
        ? recordDir
        : process.env.OFICINA_GRABAR === '1' && ctx.config.databasePath !== ':memory:'
          ? join(dirname(ctx.config.databasePath), 'oficina-grabaciones')
          : null;
    this.recordDir = dir;
    this.recorder = dir ? new Recorder(dir, () => ctx.now()) : null;
    for (const f of floors) {
      if (f.enObras || !f.cwd) continue;
      const session = new FloorSession(ctx, { ...f, cwd: f.cwd }, engineOpts);
      const rt: FloorRuntime = { session, machine: new FloorActivityMachine(f.equipo, f.cadena, () => ctx.now()), mode: session.currentMode, player: null };
      this.runtimes.set(f.id, rt);
      session.subscribe(() => this.onSessionChange(f.id, rt));
      session.onSdkMessage((msg) => this.onSdk(f.id, rt, msg));
      const ejecutor = new Ejecutor({ bus: this.bus, corredor, cwd: f.cwd, semaforo: semaforoGlobal, esGratuito, alTope: (...a) => session.preguntarTope(...a) });
      this.ejecutores.set(f.id, ejecutor);
      session.conectarCoordinador({
        bus: this.bus,
        ejecutor,
        vaultPath: this.vaultPath,
        fecha,
        // Se difiere para que el piso termine de cerrar su turno antes de empezar el siguiente.
        alAcabar: () => setImmediate(() => this.procesarCola(f.id)),
      });
    }
    this.fuentes = fuentes;
    for (const f of Object.values(fuentes)) f.alCambiar(() => this.emit());
    // Las tareas y los agentes de su propio bus se ven como personitas (T5).
    this.conectarBus(this.bus);
  }

  private buscarPlanta(piso: string): FloorConfig | null {
    const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
    const q = sinTildes(piso);
    return this.floors.find((x) => String(x.numero) === q || x.id.toLowerCase() === q || [x.nombre, ...(x.alias ?? [])].some((n) => sinTildes(n) === q)) ?? null;
  }

  /**
   * Crea una tarea delegada (modo coordinador) en una planta y la empieza, o la deja en cola si el piso
   * está ocupado. La misma clave anti-duplicados devuelve la tarea existente sin lanzar nada.
   * No espera al resultado: llega por el bus (`tarea:terminada` / `tarea:fallida`).
   */
  encargarTarea(p: PeticionTarea): ResultadoEncargo {
    const f = this.buscarPlanta(p.planta);
    if (!f) return { ok: false, error: `no existe la planta «${p.planta}»` };
    if (f.soloChat) return { ok: false, error: mensajeSoloChat(f) };
    const rt = this.runtimes.get(f.id);
    if (!rt) return { ok: false, error: f.preparada ? `la planta ${f.nombre} aún no está operativa` : `el piso ${f.numero} está en obras` };
    const instruccion = p.instruccion.trim();
    if (!instruccion) return { ok: false, error: 'la instrucción está vacía' };
    const { tarea, nueva } = this.bus.crearTarea({
      planta: f.id,
      origen: p.origen,
      instruccion,
      textoOriginal: p.textoOriginal ?? null,
      negocio: p.negocio ?? null,
      mensajeId: p.mensajeId,
      topeTokens: p.topeTokens ?? configEjecutor().topeTokens,
    });
    if (nueva) this.procesarCola(f.id);
    const actual = this.bus.store.tarea(tarea.id) ?? tarea;
    return { ok: true, tareaId: tarea.id, nueva, planta: `${f.numero} (${f.nombre})`, estado: actual.estado };
  }

  /** Si el piso está libre, empieza la tarea pendiente más antigua de esa planta. */
  procesarCola(floorId: string): void {
    if (this.cerrada) return;
    const rt = this.runtimes.get(floorId);
    if (!rt || rt.session.busy || rt.session.tareaActual) return;
    const siguiente = this.bus.store.tareas({ estados: ['pendiente'], planta: floorId, limite: 500 }).at(-1);
    if (!siguiente) return;
    if (rt.machine.demo) this.endDemo(rt);
    const r = rt.session.iniciarTarea(siguiente, siguiente.checkpoint != null);
    if (!r.ok) this.bus.estadoTarea(siguiente.id, 'fallida', { error: r.error }, r.error);
  }

  /** Cancela una tarea: para sus agentes y al coordinador si está en marcha. */
  async cancelarTarea(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const t = this.bus.store.tarea(id);
    if (!t) return { ok: false, error: 'esa tarea no existe' };
    if (['terminada', 'fallida', 'cancelada'].includes(t.estado)) return { ok: false, error: `la tarea ya está ${t.estado}` };
    this.bus.estadoTarea(id, 'cancelada', { error: 'cancelada por Dani' }, 'cancelada por Dani');
    this.ejecutores.get(t.planta)?.cortar(id, 'cancelada por Dani');
    const rt = this.runtimes.get(t.planta);
    if (rt?.session.tareaActual === id) await rt.session.cortarTarea('cancelada por Dani');
    return { ok: true };
  }

  /**
   * Reanuda una tarea interrumpida: solo se relanzan los agentes que no terminaron (los terminados se
   * reutilizan por su id `<tarea>:<id del plan>`). Si el piso está ocupado, queda en cola.
   */
  reanudarTarea(id: string): { ok: true; estado: OfficeTaskStatus } | { ok: false; error: string } {
    const t = this.bus.store.tarea(id);
    if (!t) return { ok: false, error: 'esa tarea no existe' };
    if (t.estado !== 'interrumpida' && t.estado !== 'fallida') return { ok: false, error: `solo se reanuda una tarea interrumpida o fallida (está ${t.estado})` };
    if (!this.runtimes.has(t.planta)) return { ok: false, error: 'esa planta no está operativa' };
    this.ejecutores.get(t.planta)?.rearmar(id);
    // Si se paró por el tope, reanudar da otro margen entero: con el antiguo se cortaría al instante.
    const margen = configEjecutor().topeTokens;
    if (t.tokens >= (t.topeTokens ?? margen)) this.bus.store.actualizarTarea(id, { topeTokens: t.tokens + margen });
    // Pasa por la cola: con checkpoint, el coordinador recibe el plan anterior para reutilizar resultados.
    this.bus.estadoTarea(id, 'pendiente', { error: null, checkpoint: t.checkpoint ?? { reanudada: true } }, 'reanudada por Dani');
    this.procesarCola(t.planta);
    return { ok: true, estado: this.bus.store.tarea(id)!.estado };
  }

  private reanudable(floorId: string): { id: string; instruccion: string } | null {
    const t = this.bus.store.tareas({ planta: floorId, limite: 1 })[0];
    return t && (t.estado === 'fallida' || t.estado === 'interrumpida') ? { id: t.id, instruccion: t.instruccion.slice(0, 120) } : null;
  }

  /** Sesión de un piso activo; null si no existe o está en obras. */
  floor(id: string): FloorSession | null {
    return this.runtimes.get(id)?.session ?? null;
  }

  /**
   * Reproduce una grabación en la oficina de ese piso (sin chat ni tokens).
   * Sin `file`, usa la ideas-negocio de ejemplo. Devuelve false si el piso no existe o está trabajando.
   */
  startDemo(floorId: string, opts: { speed?: number; grabacion?: string } = {}): boolean {
    const rt = this.runtimes.get(floorId);
    if (!rt || rt.session.busy || rt.session.tareaActual) return false;
    let steps: RecordedStep[];
    if (opts.grabacion) {
      // Solo nombres de la carpeta de grabaciones de ese piso: nunca rutas libres.
      if (!this.recordings(floorId).includes(opts.grabacion)) return false;
      steps = readRecording(join(this.recordDir!, opts.grabacion));
    } else steps = sampleIdeasNegocio();
    rt.player?.stop();
    rt.machine.reset();
    rt.machine.demo = true;
    rt.player = new DemoPlayer(
      steps,
      (ev) => {
        rt.machine.apply(ev);
        this.emit();
      },
      () => {
        // Se acabó la grabación: deja a la vista el estado final, pero ya no está reproduciendo.
        rt.player = null;
        rt.machine.demo = false;
        this.emit();
      },
    );
    rt.player.play(opts.speed ?? 1);
    this.emit();
    return true;
  }

  /**
   * Orden de Atlas para un piso (por número, id o nombre). Se manda al chat del coordinador como
   * si la escribiera Dani (mismo cambio a modo completo) y no se espera al resultado.
   */
  encargar(piso: string, orden: string): { ok: true; piso: string } | { ok: false; error: string } {
    const f = this.buscarPlanta(piso);
    if (!f) return { ok: false, error: `no existe el piso «${piso}»` };
    const rt = this.runtimes.get(f.id);
    if (!rt) return { ok: false, error: `el piso ${f.numero} está en obras` };
    if (rt.session.busy) return { ok: false, error: `el piso ${f.nombre} está ocupado; espera a que termine o díselo en su chat` };
    // Una orden nueva no puede pasar por la respuesta de Dani a lo que preguntó la skill (puede ser un permiso de gasto).
    if (rt.session.tareaActual) return { ok: false, error: `el piso ${f.nombre} espera una respuesta de Dani; tiene que contestar en el chat del piso o cancelar esa tarea` };
    const text = orden.trim();
    if (!text) return { ok: false, error: 'la orden está vacía' };
    rt.session.send(text, 'atlas').catch(() => undefined); // el error ya queda en el chat del piso
    return { ok: true, piso: `${f.numero} (${f.nombre})` };
  }

  /** Carpeta de trabajo de una planta operativa (para servir sus documentos). */
  carpetaPlanta(id: string): string | null {
    return this.runtimes.get(id)?.session.config.cwd ?? null;
  }

  /** Informes anteriores del piso para el archivador (null si el piso no existe o está en obras). */
  reports(floorId: string): OfficeReport[] | null {
    const rt = this.runtimes.get(floorId);
    if (!rt) return null;
    // Las notas del modo coordinador van todas a la misma carpeta del cerebro: cada piso enseña las de sus
    // tareas; las que no tienen tarea conocida (base de datos nueva, nota a mano) van al piso 1.
    const primero = this.floors.filter((f) => this.runtimes.has(f.id)).sort((a, b) => a.numero - b.numero)[0];
    return listarInformes(rt.session.config.cwd, this.vaultPath, 60, {
      floorId,
      notasCerebro: true,
      webDeTarea: (id) => this.bus.store.tarea(id)?.web ?? null,
      esDelPiso: (id) => {
        const t = id ? this.bus.store.tarea(id) : null;
        return t ? t.planta === floorId : primero?.id === floorId;
      },
    });
  }

  /**
   * «Encargar al equipo» desde el chat del piso: el mensaje de Dani se convierte en una tarea del bus (modo
   * coordinador con subagentes reales). Si el piso está ocupado, queda en cola.
   */
  encargarDesdeChat(floorId: string, texto: string, negocio: string | null = null): ResultadoEncargo {
    if (!this.runtimes.has(floorId)) return { ok: false, error: 'Ese piso no existe o está en obras' };
    const { instruccion, textoOriginal } = partirEncargo(texto);
    return this.encargarTarea({ planta: floorId, instruccion, origen: 'chat', mensajeId: `chat:${randomUUID()}`, textoOriginal, negocio });
  }

  /** Permisos pendientes de todos los pisos (para responderlos desde Telegram). */
  permisos(): (AtlasPermissionRequest & { piso: string })[] {
    return [...this.runtimes.values()].flatMap((rt) => rt.session.state().pending.map((p) => ({ ...p, piso: rt.session.config.nombre })));
  }

  /** Responde un permiso esté en el piso que esté. false si ya no estaba pendiente. */
  responderPermiso(id: string, allow: boolean): boolean {
    return [...this.runtimes.values()].some((rt) => rt.session.answer(id, allow));
  }

  /** Modo automático de un piso: los permisos que pedirían tarjeta se aprueban solos. */
  setNivel(floorId: string, nivel: NivelPermiso): boolean {
    const rt = this.runtimes.get(floorId);
    if (!rt) return false;
    rt.session.setNivel(nivel);
    return true;
  }

  /** Grabaciones disponibles de un piso (nombres de archivo). */
  recordings(floorId: string): string[] {
    if (!this.recordDir || !existsSync(this.recordDir)) return [];
    return readdirSync(this.recordDir)
      .filter((n) => n.startsWith(`${floorId}-`) && /^[\w.-]+\.jsonl$/.test(n))
      .sort();
  }

  stopDemo(floorId: string): boolean {
    const rt = this.runtimes.get(floorId);
    if (!rt?.machine.demo) return false;
    this.endDemo(rt);
    this.emit();
    return true;
  }

  private endDemo(rt: FloorRuntime): void {
    rt.player?.stop();
    rt.player = null;
    rt.machine.demo = false;
    rt.machine.reset();
  }

  /**
   * Conecta el bus de tareas: las tareas y los agentes del modo coordinador se ven como personitas.
   * Devuelve la función para desconectar.
   */
  conectarBus(bus: TaskBus): () => void {
    const ya = this.busesConectados.get(bus);
    if (ya) return ya;
    const aPiso = (planta: string) => {
      const rt = this.runtimes.get(planta);
      if (!rt) return null;
      let eq = this.equipos.get(planta);
      if (!eq) {
        const cfg = rt.session.config;
        const fijos = cfg.cadena.filter((id) => cfg.equipo.some((w) => w.id === id));
        eq = new ActividadEquipo({ fijos, nombreCoordinador: cfg.equipo[0]?.nombre, now: () => new Date(), onCambio: () => this.emit() });
        this.equipos.set(planta, eq);
      }
      return eq;
    };
    const quitar = [
      bus.on('tarea:creada', ({ tarea }) => void (aPiso(tarea.planta)?.tarea(tarea), this.emit())),
      bus.on('tarea:estado', ({ tarea }) => void (aPiso(tarea.planta)?.tarea(tarea), this.emit())),
      bus.on('agente:estado', ({ agente }) => {
        const tarea = bus.store.tarea(agente.tareaId);
        const eq = tarea && aPiso(tarea.planta);
        if (!eq) return;
        eq.tarea(tarea);
        eq.agente(agente, tarea.instruccion.slice(0, 80));
        this.emit();
      }),
      bus.on('agente:herramienta', ({ agente, herramienta }) => {
        const tarea = bus.store.tarea(agente.tareaId);
        if (tarea) this.herramientaAgente(tarea.planta, agente.id, { id: `${agente.id}:${herramienta}`, name: herramienta, input: {} });
      }),
    ];
    const desconectar = () => {
      quitar.forEach((q) => q());
      this.busesConectados.delete(bus);
    };
    this.busesConectados.set(bus, desconectar);
    return desconectar;
  }

  /** Herramienta que usa un agente del modo coordinador (define su gesto). */
  herramientaAgente(planta: string, agenteId: string, uso: ToolUseLite): void {
    const eq = this.equipos.get(planta);
    if (!eq) return;
    eq.herramienta(agenteId, uso);
    this.emit();
  }

  private onSdk(floorId: string, rt: FloorRuntime, msg: SDKMessage): void {
    for (const fn of this.sdkListeners) fn(floorId, msg);
    const ev = toOfficeEvent(msg);
    if (!ev) return;
    this.equipos.get(floorId)?.evento(ev);
    if (rt.mode === 'completo') this.recorder?.write(floorId, forRecording(ev));
    if (rt.machine.demo) this.endDemo(rt); // lo real manda sobre la demostración
    rt.machine.apply(ev);
    this.emit();
  }

  private onSessionChange(floorId: string, rt: FloorRuntime): void {
    const mode = rt.session.currentMode;
    if (mode !== rt.mode) {
      rt.mode = mode;
      if (mode === 'completo') this.recorder?.begin(floorId);
      // El piso se apaga (inactividad, reinicio): todos vuelven a fumadores.
      else if (!rt.machine.demo) rt.machine.reset();
    }
    rt.machine.setPending(rt.session.state().pending.map((p) => p.toolUseId));
    // Una tarea encargada mientras el piso respondía en el chat espera en cola: al quedar libre, empieza.
    if (!rt.session.busy && !rt.session.tareaActual) setImmediate(() => this.procesarCola(floorId));
    this.emit();
  }

  state(): OfficeState {
    return {
      floors: this.floors.map((f): OfficeFloorState => {
        const rt = this.runtimes.get(f.id);
        const chat = rt?.session.state() ?? null;
        const mode = rt?.session.currentMode ?? 'ligero';
        const fuente = rt && !rt.machine.demo ? this.fuentes[f.id] : undefined;
        const actividad = fuente ? fuente.actividad() : rt ? (this.equipos.get(f.id)?.aplicar(rt.machine.snapshot()) ?? rt.machine.snapshot()) : null;
        return {
          id: f.id,
          numero: f.numero,
          nombre: f.nombre,
          enObras: f.enObras,
          mode,
          chat,
          // En modo ligero o completo, el coordinador ocupado no sale descansando.
          actividad: actividad && chat ? coordinadorOcupado(actividad, chat.status, mode) : actividad,
          nivel: rt?.session.nivel ?? 'preguntar',
          reanudable: rt && !rt.session.busy && !rt.session.tareaActual ? this.reanudable(f.id) : null,
        };
      }),
    };
  }

  /** Cifras del canal del piso (null si no lleva ninguno). */
  canal(id: string, hoy: string, tz: string): DatosCanal | null {
    return this.fuentes[id]?.canalDe?.(hoy, tz) ?? null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Cada mensaje del SDK de cualquier piso (la parte 2 lo traduce a movimientos de las personitas). */
  onSdkMessage(fn: (floorId: string, msg: SDKMessage) => void): () => void {
    this.sdkListeners.add(fn);
    return () => this.sdkListeners.delete(fn);
  }

  shutdown(): void {
    this.cerrada = true;
    for (const f of Object.values(this.fuentes)) f.parar();
    for (const rt of this.runtimes.values()) {
      rt.player?.stop();
      rt.session.shutdown();
    }
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
