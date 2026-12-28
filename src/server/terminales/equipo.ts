// Coordinador del equipo de terminales (fase 7, paso 8).
// - Da a cada terminal (al arrancar) una clave aleatoria para el MCP «equipo»; solo vive en memoria.
// - Herramientas: estado, enviar_mensaje (solo siguiendo las líneas de la red), leer_mensajes y entregar_resultado.
// - Avisos tecleados (decisión de Dani, 2026-11-19): cuando a una terminal le llega un mensaje, y solo si está
//   «esperando», la app teclea una línea fija y aparte Enter. Si está trabajando, espera a que acabe; nunca
//   teclea si pide permiso. El texto de los mensajes nunca se teclea: la CLI lo lee con leer_mensajes.
// - El equipo termina cuando entregan todas las terminales de la última capa (o Dani pulsa «Terminar»).

import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  MAX_ENTREGA_EQUIPO,
  MAX_MENSAJE_EQUIPO,
  MAX_MENSAJES_EQUIPO,
  MAX_MENSAJES_LEIDOS,
  MAX_TAREA_EQUIPO,
  NOMBRE_ROL,
  coordinadores,
  destinosDe,
  limpiarTexto,
  miembrosDe,
  nodoDeSesion,
  origenesDe,
  puedeEscribir,
  quienesEntregan,
  rolDe,
  type EquipoDeRed,
  type MensajeVisto,
  type TeamRun,
} from '@shared/equipo';
import type { RolEquipo } from '@shared/equipo';
import type { RedTerminales } from '@shared/redes';
import type { TerminalEvent, TerminalSession } from '@shared/terminales';
import type { AvisoNuevo } from '../oficina/avisos';
import type { EquipoStore } from './equipos';

/** Lo que el coordinador necesita del gestor (así se prueba sin procesos). */
export interface GestorEquipo {
  on(fn: (ev: TerminalEvent) => void): () => void;
  obtener(id: string): TerminalSession;
  estaViva(id: string): boolean;
  escribir(id: string, datos: string): void;
  /** Últimas líneas con texto de la pantalla (para ver si el aviso se quedó en la entrada). */
  vistaDe?(id: string): string[];
}

export interface RedesEquipo {
  listar(): RedTerminales[];
  obtener(id: string): RedTerminales | null;
}

export interface DependenciasEquipo {
  gestor: GestorEquipo;
  redes: RedesEquipo;
  store: EquipoStore;
  /** Aviso para Atlas (y Telegram). */
  avisar?: (a: AvisoNuevo) => void;
  tareaExiste?: (id: string) => boolean;
  esperar?: (ms: number) => Promise<void>;
  /** Lo que se espera con la terminal «esperando» antes de teclear (el detector a veces parpadea). */
  calmaMs?: number;
  ahora?: () => number;
}

export class ErrorEquipo extends Error {}

export const AVISO_TAREA = '[equipo] Tienes una tarea nueva del equipo. Llama a la herramienta «estado» del MCP equipo para leerla y sigue sus instrucciones.';
export const AVISO_MENSAJE = '[equipo] Tienes mensajes nuevos del equipo. Llama a la herramienta «leer_mensajes» del MCP equipo y sigue con la tarea.';

export const AVISO_SEGUIR = '[equipo] La app se reinició y tu equipo sigue en curso. Llama a «estado» y a «leer_mensajes» del MCP equipo y continúa tu parte donde la dejaste.';

const INSTRUCCIONES_ROL: Record<RolEquipo, string> = {
  coordinador: 'Eres la coordinadora: reparte el trabajo entre las terminales a las que puedes escribir con enviar_mensaje, con encargos claros y concretos.',
  miembro: 'Haz lo que te encarguen. Cuando acabes, manda tu resultado con enviar_mensaje a las terminales a las que puedes escribir.',
  entrega: 'Eres de la última capa: junta lo que te llegue y, cuando esté listo, llama a entregar_resultado con el resultado final (no basta con escribirlo en pantalla).',
  solo: 'Eres la única capa: haz la tarea y llama a entregar_resultado con el resultado final (no basta con escribirlo en pantalla).',
};

type TipoAviso = 'tarea' | 'mensaje' | 'seguir';
const TEXTO_AVISO: Record<TipoAviso, string> = { tarea: AVISO_TAREA, mensaje: AVISO_MENSAJE, seguir: AVISO_SEGUIR };

const VISTOS_MAX = 40;
/** Pausa entre el texto del aviso y el Enter (si llega muy seguido, la CLI puede tomarlo como parte de un pegado). */
const ESPERA_ENTER_MS = 500;
const CALMA_TRAS_ARRANQUE_MS = 5000;
/** Cuándo se mira si el Enter entró. */
const COMPROBAR_ENTER_MS = 2500;

export class EquipoService {
  private readonly claves = new Map<string, string>(); // sesionId → clave
  private readonly pendientes = new Map<string, TipoAviso>();
  private readonly tecleando = new Set<string>();
  /** Terminales con el aviso ya tecleado pero sin Enter (se cortó por un permiso). */
  private readonly sinEnter = new Set<string>();
  /** Terminales recién arrancadas o reanudadas: al quedar esperando se recuperan los avisos perdidos. */
  private readonly recien = new Set<string>();
  /** Avisos recuperados tras un arranque: se teclean con más calma. */
  private readonly trasArranque = new Set<string>();
  private readonly vistos: MensajeVisto[] = [];
  private readonly oyentes = new Set<() => void>();
  private readonly esperar: (ms: number) => Promise<void>;
  private readonly calma: number;
  private readonly off: () => void;

  constructor(private readonly d: DependenciasEquipo) {
    this.esperar = d.esperar ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.calma = d.calmaMs ?? 1500;
    this.off = d.gestor.on((ev) => {
      if (ev.tipo === 'estado') {
        if (ev.estado === 'esperando') {
          if (this.recien.delete(ev.sesionId)) {
            this.recuperarAvisos(ev.sesionId);
            if (this.pendientes.has(ev.sesionId)) this.trasArranque.add(ev.sesionId);
          }
          void this.avisarSiToca(ev.sesionId);
        }
        if (ev.estado !== 'esperando') this.cambio();
      } else if (ev.tipo === 'cerrada') {
        this.claves.delete(ev.sesionId);
        this.pendientes.delete(ev.sesionId);
        this.recien.delete(ev.sesionId);
        this.sinEnter.delete(ev.sesionId);
      }
    });
  }

  dispose(): void {
    this.off();
  }

  // ---------- claves del MCP ----------

  /** Clave nueva para una terminal que arranca (la anterior deja de valer). */
  nuevaClave(sesionId: string): string {
    const clave = randomBytes(32).toString('base64url');
    this.claves.set(sesionId, clave);
    this.recien.add(sesionId);
    this.sinEnter.delete(sesionId); // proceso nuevo: su entrada está vacía
    return clave;
  }

  /** La terminal dueña de una clave (comparación en tiempo constante), o null. */
  sesionDeClave(clave: string | undefined | null): string | null {
    if (!clave) return null;
    const b = Buffer.from(clave);
    for (const [sesion, c] of this.claves) {
      const a = Buffer.from(c);
      if (a.length === b.length && timingSafeEqual(a, b)) return sesion;
    }
    return null;
  }

  // ---------- estado para la interfaz ----------

  subscribe(fn: () => void): () => void {
    this.oyentes.add(fn);
    return () => this.oyentes.delete(fn);
  }

  private cambio(): void {
    for (const fn of this.oyentes) fn();
  }

  /** El último equipo de cada red y los mensajes recientes (para iluminar las líneas). */
  state(): { equipos: Record<string, EquipoDeRed>; mensajes: MensajeVisto[] } {
    const equipos: Record<string, EquipoDeRed> = {};
    for (const red of this.d.redes.listar()) {
      const run = this.d.store.ultimo(red.id);
      if (run) equipos[red.id] = { run, miembros: miembrosDe(red, run, this.d.store.mensajes(run.id)) };
    }
    return { equipos, mensajes: [...this.vistos] };
  }

  /** ¿La terminal está en una red con un equipo trabajando? (entonces no se puede quitar de la lista) */
  sesionEnEquipo(sesionId: string): boolean {
    return !!this.contexto(sesionId)?.run;
  }

  /** ¿La red tiene un equipo trabajando? (entonces su forma no se puede cambiar) */
  enCurso(redId: string): boolean {
    return this.d.store.enCurso(redId) !== null;
  }

  // ---------- acciones de Dani ----------

  lanzar(redId: string, tareaIn: unknown, taskIdIn: unknown): TeamRun {
    const red = this.d.redes.obtener(redId);
    if (!red) throw new ErrorEquipo('Esa red no existe');
    const tarea = limpiarTexto(tareaIn, MAX_TAREA_EQUIPO);
    if (!tarea) throw new ErrorEquipo('Escribe la tarea del equipo');
    let taskId: string | null = null;
    if (taskIdIn !== undefined && taskIdIn !== null && taskIdIn !== '') {
      if (typeof taskIdIn !== 'string' || !(this.d.tareaExiste?.(taskIdIn) ?? false)) throw new ErrorEquipo('Esa tarea del dashboard no existe');
      taskId = taskIdIn;
    }
    if (this.d.store.enCurso(redId)) throw new ErrorEquipo('Esta red ya tiene un equipo en curso: termínalo antes');
    const jefes = coordinadores(red).filter((s) => this.d.gestor.estaViva(s));
    if (jefes.length === 0) throw new ErrorEquipo('La capa 1 no tiene ninguna terminal en marcha');
    const run = this.d.store.crear(redId, tarea, taskId);
    for (const s of jefes) this.marcar(s, 'tarea');
    this.cambio();
    return run;
  }

  terminar(redId: string): TeamRun | null {
    const run = this.d.store.enCurso(redId);
    if (!run) return null;
    for (const s of this.d.redes.obtener(redId)?.nodos ?? []) {
      if (!s.sesionId) continue;
      this.pendientes.delete(s.sesionId);
      this.sinEnter.delete(s.sesionId);
    }
    const fin = this.d.store.terminar(run.id, 'detenido');
    this.cambio();
    return fin;
  }

  // ---------- herramientas del MCP ----------

  /** Red y equipo en curso de una terminal. */
  private contexto(sesionId: string): { red: RedTerminales; run: TeamRun | null } | null {
    for (const red of this.d.redes.listar()) {
      if (nodoDeSesion(red, sesionId)) return { red, run: this.d.store.enCurso(red.id) };
    }
    return null;
  }

  private nombre(sesionId: string): string {
    try {
      return this.d.gestor.obtener(sesionId).nombre;
    } catch {
      return 'terminal quitada';
    }
  }

  private persona(sesionId: string) {
    return { id: sesionId, nombre: this.nombre(sesionId) };
  }

  herramientaEstado(sesionId: string): string {
    const ctx = this.contexto(sesionId);
    if (!ctx) return 'No estás en ningún equipo: esta terminal no está en ninguna red. Trabaja con normalidad.';
    const { red, run } = ctx;
    const nodo = nodoDeSesion(red, sesionId)!;
    const rol = rolDe(red, nodo);
    return JSON.stringify({
      equipo: red.nombre,
      tu: { nombre: this.nombre(sesionId), capa: nodo.capa + 1, rol: NOMBRE_ROL[rol] },
      tarea: run ? run.tarea : null,
      estadoEquipo: run ? 'en curso' : 'sin tarea en curso (espera a que Dani encargue una)',
      puedesEscribirA: destinosDe(red, nodo.id).map((s) => this.persona(s)),
      teEscriben: origenesDe(red, nodo.id).map((s) => this.persona(s)),
      mensajesSinLeer: run ? this.d.store.sinLeer(run.id, sesionId) : 0,
      yaEntregaste: run ? run.entregas.some((e) => e.sesionId === sesionId) : false,
      instrucciones: run ? INSTRUCCIONES_ROL[rol] : 'No hay nada que hacer hasta que haya una tarea.',
    });
  }

  herramientaEnviar(sesionId: string, paraIn: unknown, textoIn: unknown): string {
    const ctx = this.contexto(sesionId);
    if (!ctx?.run) throw new ErrorEquipo(ctx ? 'El equipo no tiene ninguna tarea en curso.' : 'No estás en ningún equipo.');
    const { red, run } = ctx;
    const texto = limpiarTexto(textoIn, MAX_MENSAJE_EQUIPO + 1);
    if (!texto) throw new ErrorEquipo('El mensaje está vacío.');
    if (texto.length > MAX_MENSAJE_EQUIPO) throw new ErrorEquipo(`El mensaje es demasiado largo (máximo ${MAX_MENSAJE_EQUIPO} caracteres).`);
    const destinos = destinosDe(red, nodoDeSesion(red, sesionId)!.id);
    const para = typeof paraIn === 'string' ? paraIn.trim() : '';
    const a = destinos.find((s) => s === para) ?? destinos.filter((s) => this.nombre(s).toLowerCase() === para.toLowerCase())[0];
    if (!a || !puedeEscribir(red, sesionId, a)) {
      const lista = destinos.map((s) => `${this.nombre(s)} (${s})`).join(', ') || 'nadie';
      throw new ErrorEquipo(`No puedes escribir a «${para}»: solo a las terminales unidas por una línea. Puedes escribir a: ${lista}.`);
    }
    if (this.d.store.contarMensajes(run.id) >= MAX_MENSAJES_EQUIPO) throw new ErrorEquipo('El equipo ya ha mandado demasiados mensajes; avisa a Dani.');
    this.d.store.enviar(run.id, sesionId, a, texto);
    const nodoA = nodoDeSesion(red, a)!;
    this.vistos.push({ redId: red.id, de: nodoDeSesion(red, sesionId)!.id, a: nodoA.id, at: new Date(this.d.ahora?.() ?? Date.now()).toISOString() });
    if (this.vistos.length > VISTOS_MAX) this.vistos.splice(0, this.vistos.length - VISTOS_MAX);
    this.marcar(a, 'mensaje');
    this.cambio();
    return `Mensaje enviado a ${this.nombre(a)}.`;
  }

  herramientaLeer(sesionId: string): string {
    const ctx = this.contexto(sesionId);
    if (!ctx?.run) return ctx ? 'El equipo no tiene ninguna tarea en curso.' : 'No estás en ningún equipo.';
    const { mensajes, quedan } = this.d.store.leer(ctx.run.id, sesionId, MAX_MENSAJES_LEIDOS);
    this.pendientes.delete(sesionId);
    if (mensajes.length) this.cambio();
    return JSON.stringify({
      mensajes: mensajes.map((m) => ({ de: this.persona(m.de), texto: m.texto, enviado: m.createdAt })),
      quedanSinLeer: quedan,
      ...(mensajes.length === 0 ? { nota: 'No tienes mensajes nuevos.' } : {}),
      // Se repite aquí: tras el aviso de mensaje la CLI a veces no llama a «estado» y no sabe que debe entregar.
      instrucciones: INSTRUCCIONES_ROL[rolDe(ctx.red, nodoDeSesion(ctx.red, sesionId)!)],
    });
  }

  herramientaEntregar(sesionId: string, textoIn: unknown): string {
    const ctx = this.contexto(sesionId);
    if (!ctx?.run) throw new ErrorEquipo(ctx ? 'El equipo no tiene ninguna tarea en curso.' : 'No estás en ningún equipo.');
    const { red, run } = ctx;
    const entregan = quienesEntregan(red);
    if (!entregan.includes(sesionId)) throw new ErrorEquipo('Solo entrega el resultado la última capa. Manda tu parte con enviar_mensaje.');
    const texto = limpiarTexto(textoIn, MAX_ENTREGA_EQUIPO + 1);
    if (!texto) throw new ErrorEquipo('El resultado está vacío.');
    if (texto.length > MAX_ENTREGA_EQUIPO) throw new ErrorEquipo(`El resultado es demasiado largo (máximo ${MAX_ENTREGA_EQUIPO} caracteres).`);
    const nuevo = this.d.store.entregar(run.id, sesionId, texto)!;
    const faltan = entregan.filter((s) => !nuevo.entregas.some((e) => e.sesionId === s));
    if (faltan.length === 0) {
      this.d.store.terminar(run.id, 'entregado');
      this.d.avisar?.({ tipo: 'terminado', terminal: coordinadores(red)[0] ?? sesionId, texto: `El equipo «${red.nombre}» ha entregado el resultado.`, demo: false });
    }
    this.cambio();
    return faltan.length === 0
      ? 'Resultado entregado. El equipo ha terminado.'
      : `Resultado entregado. Faltan por entregar: ${faltan.map((s) => this.nombre(s)).join(', ')}.`;
  }

  // ---------- avisos tecleados ----------

  private marcar(sesionId: string, tipo: 'tarea' | 'mensaje'): void {
    // Una tarea nueva pesa más que un mensaje: no se pierde si llega un mensaje antes de avisar.
    if (this.pendientes.get(sesionId) !== 'tarea') this.pendientes.set(sesionId, tipo);
    void this.avisarSiToca(sesionId);
  }

  /**
   * Los avisos pendientes solo viven en memoria: tras reiniciar la app o reanudar una terminal se rehacen
   * desde la BD. Solo una vez por arranque: mensajes sin leer → «mensaje»; coordinadora que aún no mandó nada →
   * «tarea»; quien ya tenía trabajo (coordinadora, o le llegó algún mensaje) y no ha entregado → «seguir»
   * (la CLI reanudada se queda quieta en su entrada aunque estuviera a medias).
   */
  private recuperarAvisos(sesionId: string): void {
    const ctx = this.contexto(sesionId);
    if (!ctx?.run || this.pendientes.has(sesionId)) return;
    if (this.d.store.sinLeer(ctx.run.id, sesionId) > 0) {
      this.pendientes.set(sesionId, 'mensaje');
      return;
    }
    const nodo = nodoDeSesion(ctx.red, sesionId);
    if (!nodo || ctx.run.entregas.some((e) => e.sesionId === sesionId)) return;
    const mensajes = this.d.store.mensajes(ctx.run.id);
    const coordina = rolDe(ctx.red, nodo) === 'coordinador';
    if (coordina && !mensajes.some((m) => m.de === sesionId)) this.pendientes.set(sesionId, 'tarea');
    else if (coordina || mensajes.some((m) => m.a === sesionId)) this.pendientes.set(sesionId, 'seguir');
  }

  private libre(id: string): boolean {
    if (!this.d.gestor.estaViva(id)) return false;
    const s = this.d.gestor.obtener(id);
    return s.proveedor !== 'powershell' && s.estado === 'esperando';
  }

  private async avisarSiToca(sesionId: string): Promise<void> {
    if (!this.pendientes.has(sesionId) || this.tecleando.has(sesionId) || !this.libre(sesionId)) return;
    this.tecleando.add(sesionId);
    try {
      // Recién arrancada o reanudada: la CLI parece esperar pero aún carga (y se come el Enter). Más calma.
      await this.esperar(this.trasArranque.delete(sesionId) ? CALMA_TRAS_ARRANQUE_MS : this.calma);
      const tipo = this.pendientes.get(sesionId);
      if (!tipo || !this.libre(sesionId)) return;
      // Si una vez anterior se tecleó el texto pero no el Enter, el texto sigue en la entrada: solo falta el Enter.
      const yaTecleado = this.sinEnter.has(sesionId);
      if (!yaTecleado && tipo === 'mensaje' && !this.tieneSinLeer(sesionId)) {
        this.pendientes.delete(sesionId);
        return;
      }
      if (!yaTecleado) {
        this.d.gestor.escribir(sesionId, TEXTO_AVISO[tipo]);
        this.sinEnter.add(sesionId);
        await this.esperar(ESPERA_ENTER_MS);
      }
      // Se vuelve a mirar antes del Enter: si ahora pide permiso, un Enter aceptaría la opción por defecto.
      // Solo cuenta el permiso: el eco del texto tecleado hace que la terminal parezca «activa» un momento.
      if (!this.d.gestor.estaViva(sesionId) || this.d.gestor.obtener(sesionId).estado === 'permiso') return;
      this.d.gestor.escribir(sesionId, '\r');
      this.sinEnter.delete(sesionId);
      this.pendientes.delete(sesionId);
      // A veces la CLI se come el Enter (visto con Claude recién reanudado): si al rato sigue esperando con el
      // aviso a la vista en la entrada, un Enter más. Una sola vez; un Enter con la entrada vacía no hace nada.
      await this.esperar(COMPROBAR_ENTER_MS);
      if (this.libre(sesionId) && this.avisoALaVista(sesionId, TEXTO_AVISO[tipo])) this.d.gestor.escribir(sesionId, '\r');
    } finally {
      this.tecleando.delete(sesionId);
    }
  }

  private avisoALaVista(sesionId: string, aviso: string): boolean {
    const vista = this.d.gestor.vistaDe?.(sesionId);
    if (!vista?.length) return false;
    // El final del aviso basta (la línea larga se parte en la pantalla); se ignoran los espacios.
    const sinEspacios = (t: string) => t.replace(/\s+/g, '');
    return sinEspacios(vista.join('')).includes(sinEspacios(aviso.slice(-24)));
  }

  private tieneSinLeer(sesionId: string): boolean {
    const ctx = this.contexto(sesionId);
    return !!ctx?.run && this.d.store.sinLeer(ctx.run.id, sesionId) > 0;
  }

  /** Para pruebas: lo que queda por avisar. */
  pendiente(sesionId: string): TipoAviso | undefined {
    return this.pendientes.get(sesionId);
  }
}

