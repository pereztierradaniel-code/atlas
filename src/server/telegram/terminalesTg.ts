// Terminales de Personal OS por Telegram (bot de Atlas):
// - Permisos: cuando una terminal pide permiso (el detector de estados lo ve en su pantalla), llega al
//   móvil con las últimas líneas y un botón por cada opción. Al pulsarlo se teclea esa opción en la
//   terminal, solo si sigue pidiendo exactamente el mismo permiso (si no, no se teclea nada).
// - Capturas: foto de la web que lleva una terminal, solo bajo pedido. Solo webs de este PC.
// Todo va solo al chat privado de Dani (la puerta ya filtra quién pulsa los botones).

import type { TerminalEvent, TerminalResumen, TerminalSession, TerminalStatus } from '@shared/terminales';
import { buscarTerminal } from '../terminales/atlasLink';
import { resumirPermiso } from './riesgo';
import { capturarWeb as capturarPorDefecto, esUrlLocal, TAMANOS, urlDeLaunchJson, urlEnSalida, type Tamano } from '../captura/web';

/** Lo que este módulo necesita del gestor de terminales (TerminalManager lo cumple). */
export interface GestorTg {
  on(fn: (ev: TerminalEvent) => void): () => void;
  state(): { sesiones: TerminalResumen[] };
  obtener(id: string): TerminalSession;
  estaViva(id: string): boolean;
  pantallaDe(id: string): string[];
  cwdDe(id: string): string | null;
  leerSalida(id: string, desde?: number): { trozos: { datos: string }[] };
  escribir(id: string, datos: string): void;
}

export interface Opcion {
  /** Texto del botón. */
  etiqueta: string;
  /** Lo que se teclea en la terminal. */
  teclas: string;
}

export interface PermisoTerminal {
  /** Texto de la pregunta tal como se ve (para el mensaje y para comprobar que sigue igual). */
  bloque: string;
  opciones: Opcion[];
}

const LINEAS_PERMISO = 16;
const OPCION = /^\s*(?:[❯›>▶●]\s*)?(\d)[.)]\s+(.{1,120}?)\s*$/;
const ATAJO = /\((esc|[a-z])\)\s*$/i;
const ESC = '\x1b';

/**
 * Lee la pregunta de permiso de la pantalla: el bloque de las últimas líneas y sus opciones numeradas
 * (Claude y Codex: «1. Yes», «2. Yes, and don't ask again…», «3. No…»). Sin opciones numeradas
 * (OpenCode u otras pantallas) se ofrecen Enter (la opción marcada) y Esc (rechazar).
 */
export function leerPermiso(pantalla: string[]): PermisoTerminal {
  const lineas = pantalla.map((l) => l.trimEnd());
  while (lineas.length && !lineas[lineas.length - 1]) lineas.pop();
  const ultimas = lineas.slice(-LINEAS_PERMISO);
  const bloque = ultimas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const opciones: Opcion[] = [];
  const vistos = new Set<string>();
  for (const l of ultimas) {
    const m = OPCION.exec(l);
    if (!m) continue;
    const num = m[1]!;
    if (vistos.has(num)) continue;
    vistos.add(num);
    const texto = m[2]!.replace(/[│┃|]+\s*$/, '').trim();
    const atajo = ATAJO.exec(texto)?.[1];
    // Si la opción trae atajo de una letra (Codex: «(y)», «(p)»), se usa; «(esc)» = Escape. Si no, el número.
    const teclas = atajo ? (atajo.toLowerCase() === 'esc' ? ESC : atajo) : num;
    opciones.push({ etiqueta: `${num}. ${texto.replace(ATAJO, '').trim()}`.slice(0, 60), teclas });
  }
  if (!opciones.length) {
    // No se sabe qué opción está marcada (el texto no trae el resaltado): el botón lo dice claro.
    opciones.push({ etiqueta: 'Enter: lo marcado (suele ser aceptar)', teclas: '\r' }, { etiqueta: 'Esc: rechazar', teclas: ESC });
  }
  return { bloque, opciones };
}

/** Llamada a la API del bot; quien la da añade siempre el chat_id de Dani. */
export type Llamar = (metodo: string, params: Record<string, unknown>) => Promise<unknown>;
export type EnviarFoto = (png: Buffer, pie: string) => Promise<void>;

export interface OpcionesTerminalesTg {
  /** Espera tras detectar el permiso para que la pantalla termine de pintarse. */
  esperaPintadoMs?: number;
  /** Cada cuánto se repasan las terminales que siguen pidiendo permiso (0 = nunca). */
  revisarMs?: number;
  capturar?: (url: string, t: Tamano) => Promise<Buffer>;
  log?: (t: string) => void;
}

/** El mismo permiso recién respondido no se vuelve a mandar antes de esto. */
const MISMA_PREGUNTA_MS = 10_000;
/** Espera tras un envío fallido. */
const REINTENTO_MS = 15_000;

interface Enviado {
  sesionId: string;
  permiso: PermisoTerminal;
  messageId: number | null;
  texto: string;
  respondido: boolean;
}

export class TerminalesTelegram {
  private off: (() => void) | null = null;
  private readonly estados = new Map<string, TerminalStatus>();
  private readonly pendientes = new Map<number, Enviado>();
  private readonly porSesion = new Map<string, number>();
  private readonly temporizadores = new Set<ReturnType<typeof setTimeout>>();
  private reloj: ReturnType<typeof setInterval> | null = null;
  /** Pantalla vista en el repaso anterior: solo se manda cuando ya no cambia. */
  private readonly vistas = new Map<string, string>();
  /** Última pregunta respondida por terminal, o el último fallo: para no repetir enseguida. */
  private readonly pausas = new Map<string, { bloque: string | null; hasta: number }>();
  // Base aleatoria por arranque: tras reiniciar, los botones de mensajes viejos no casan con permisos nuevos.
  private siguiente = 1 + Math.floor(Math.random() * 500_000_000);
  private readonly espera: number;
  private readonly capturar: (url: string, t: Tamano) => Promise<Buffer>;
  private readonly log: (t: string) => void;

  constructor(
    private readonly gestor: GestorTg,
    private readonly llamar: Llamar,
    private readonly enviarFoto: EnviarFoto,
    private readonly opts: OpcionesTerminalesTg = {},
  ) {
    this.espera = opts.esperaPintadoMs ?? 1500;
    this.capturar = opts.capturar ?? ((url, t) => capturarPorDefecto(url, t));
    this.log = opts.log ?? ((t) => console.error(t));
  }

  start(): void {
    if (this.off) return;
    this.off = this.gestor.on((ev) => {
      if (ev.tipo === 'estado') this.alCambiarEstado(ev.sesionId, ev.estado);
      else if (ev.tipo === 'cerrada') this.alCambiarEstado(ev.sesionId, 'detenida');
    });
    const ms = this.opts.revisarMs ?? 3000;
    if (ms > 0) {
      this.reloj = setInterval(() => this.revisar(), ms);
      this.reloj.unref?.();
    }
  }

  /**
   * Una terminal puede encadenar permisos sin salir del estado «permiso» (o haber fallado el envío):
   * se repasa su pantalla y, si pregunta algo que aún no tiene mensaje, se manda.
   */
  revisar(ahora = Date.now()): void {
    for (const [id, estado] of this.estados) {
      if (estado !== 'permiso' || !this.gestor.estaViva(id)) continue;
      const { bloque } = leerPermiso(this.gestor.pantallaDe(id));
      const estable = this.vistas.get(id) === bloque;
      this.vistas.set(id, bloque);
      if (!estable) continue;
      const pausa = this.pausas.get(id);
      if (pausa && ahora < pausa.hasta && (pausa.bloque === null || pausa.bloque === bloque)) continue;
      this.intentar(id);
    }
  }

  private intentar(id: string): void {
    void this.mandarPermiso(id).catch((e) => {
      this.pausas.set(id, { bloque: null, hasta: Date.now() + REINTENTO_MS });
      this.log(`[telegram-atlas] No se pudo mandar el permiso de la terminal: ${(e as Error).message}`);
    });
  }

  stop(): void {
    this.off?.();
    this.off = null;
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
    for (const t of this.temporizadores) clearTimeout(t);
    this.temporizadores.clear();
  }

  private despues(ms: number, fn: () => void): void {
    const t = setTimeout(() => {
      this.temporizadores.delete(t);
      fn();
    }, ms);
    this.temporizadores.add(t);
  }

  private nombre(id: string): string {
    try {
      return this.gestor.obtener(id).nombre;
    } catch {
      return 'Una terminal';
    }
  }

  private alCambiarEstado(id: string, estado: TerminalStatus): void {
    const antes = this.estados.get(id);
    this.estados.set(id, estado);
    if (estado === 'permiso' && antes !== 'permiso') {
      this.despues(this.espera, () => this.intentar(id));
      return;
    }
    if (estado !== 'permiso') {
      this.vistas.delete(id);
      this.pausas.delete(id);
    }
    if (antes === 'permiso' && estado !== 'permiso') void this.cerrarPermiso(id, 'Respondido en el PC (o la terminal siguió sola).');
  }

  private async mandarPermiso(id: string): Promise<void> {
    if (!this.gestor.estaViva(id) || this.estados.get(id) !== 'permiso') return;
    const permiso = leerPermiso(this.gestor.pantallaDe(id));
    const previa = this.porSesion.get(id);
    if (previa !== undefined && this.pendientes.get(previa)?.permiso.bloque === permiso.bloque) return;
    // Sin esperar: cerrarPermiso la olvida al momento y así no se cuela un segundo envío.
    if (previa !== undefined) void this.cerrarPermiso(id, 'Sustituido por otro permiso.');
    const clave = this.siguiente++;
    const texto = `🔐 Jefe, ${this.nombre(id)} pide permiso.\n${resumirPermiso(permiso.bloque)}`;
    const env: Enviado = { sesionId: id, permiso, messageId: null, texto, respondido: false };
    this.pendientes.set(clave, env);
    this.porSesion.set(id, clave);
    const teclado = permiso.opciones.map((o, i) => [{ text: o.etiqueta, callback_data: `t:${clave}:${i}` }]);
    let r: { message_id?: number } | null;
    try {
      r = (await this.llamar('sendMessage', { text: texto, reply_markup: { inline_keyboard: teclado } })) as { message_id?: number } | null;
    } catch (e) {
      // Si falla el envío, no dejar el permiso «pendiente»: así el siguiente aviso lo reintenta.
      this.pendientes.delete(clave);
      if (this.porSesion.get(id) === clave) this.porSesion.delete(id);
      throw e;
    }
    env.messageId = typeof r?.message_id === 'number' ? r.message_id : null;
  }

  private async cerrarPermiso(id: string, nota: string): Promise<void> {
    const clave = this.porSesion.get(id);
    if (clave === undefined) return;
    this.porSesion.delete(id);
    const env = this.pendientes.get(clave);
    this.pendientes.delete(clave);
    if (!env || env.respondido || env.messageId === null) return;
    await this.llamar('editMessageText', { message_id: env.messageId, text: `${env.texto}\n\n${nota}` }).catch(() => undefined);
  }

  /**
   * Botón pulsado (callback_data «t:clave:opción»). Devuelve el texto corto para answerCallbackQuery,
   * o null si el botón no es de este módulo.
   */
  async boton(data: string, messageId: number | null): Promise<string | null> {
    const m = /^t:(\d{1,9}):(\d{1,2})$/.exec(data);
    if (!m) return null;
    const env = this.pendientes.get(Number(m[1]));
    const opcion = env?.permiso.opciones[Number(m[2])];
    if (!env || !opcion) return 'Ese permiso ya no está pendiente.';
    const { sesionId } = env;
    // Solo se teclea si la terminal sigue viva, pidiendo permiso y con la MISMA pregunta en pantalla.
    const sigue =
      this.gestor.estaViva(sesionId) &&
      this.estados.get(sesionId) === 'permiso' &&
      leerPermiso(this.gestor.pantallaDe(sesionId)).bloque === env.permiso.bloque;
    if (!sigue) {
      await this.cerrarPermiso(sesionId, 'Ya no estaba pendiente: no he tecleado nada.');
      return 'Ese permiso ya no está pendiente.';
    }
    this.gestor.escribir(sesionId, opcion.teclas);
    env.respondido = true;
    this.pausas.set(sesionId, { bloque: env.permiso.bloque, hasta: Date.now() + MISMA_PREGUNTA_MS });
    this.pendientes.delete(Number(m[1]));
    this.porSesion.delete(sesionId);
    const id = messageId ?? env.messageId;
    if (id !== null) await this.llamar('editMessageText', { message_id: id, text: `${env.texto}\n\n✅ Elegido: ${opcion.etiqueta}` }).catch(() => undefined);
    return `Elegido: ${opcion.etiqueta}`;
  }

  /** Dirección de la web que lleva una terminal: la última local de su salida o la de su launch.json. */
  urlDe(id: string): string | null {
    const salida = this.gestor
      .leerSalida(id, 0)
      .trozos.map((t) => t.datos)
      .join('');
    const enSalida = urlEnSalida(salida.slice(-200_000));
    if (enSalida) return enSalida;
    const cwd = this.gestor.cwdDe(id);
    return cwd ? urlDeLaunchJson(cwd) : null;
  }

  /** Busca la terminal por nombre (o la única que tenga web si no se dice). */
  private elegir(nombre: string | undefined): { id: string; nombre: string } | { error: string } {
    const vivas = this.gestor.state().sesiones.filter((s) => s.viva);
    if (nombre?.trim()) {
      const t = buscarTerminal(vivas, nombre);
      return 'error' in t ? t : { id: t.id, nombre: t.nombre };
    }
    const conWeb = vivas.filter((s) => this.urlDe(s.id));
    if (conWeb.length === 1) return { id: conWeb[0]!.id, nombre: conWeb[0]!.nombre };
    if (!conWeb.length) return { error: 'Ninguna terminal abierta tiene una web en marcha que yo vea.' };
    return { error: `Hay varias con web: ${conWeb.map((s) => s.nombre).join(', ')}. Dime cuál.` };
  }

  /**
   * Foto de la web (ordenador y móvil) al chat de Dani. `terminal` = nombre (opcional); `url` = dirección
   * local concreta (opcional, manda sobre la de la terminal). Devuelve una frase para Atlas o Dani.
   */
  async capturaPedida(p: { terminal?: string; url?: string }): Promise<string> {
    let url = p.url?.trim() || null;
    let quien = 'Web';
    if (url && !esUrlLocal(url)) return 'Solo puedo fotografiar webs de tu PC (localhost).';
    if (!url) {
      const t = this.elegir(p.terminal);
      if ('error' in t) return t.error;
      url = this.urlDe(t.id);
      quien = t.nombre;
      if (!url) return `${t.nombre} no tiene ninguna web en marcha que yo vea (ni en su salida ni en .claude/launch.json).`;
    }
    return this.fotografiar(quien, url);
  }

  private async fotografiar(quien: string, url: string): Promise<string> {
    const fallos: string[] = [];
    for (const t of TAMANOS) {
      try {
        const png = await this.capturar(url, t);
        await this.enviarFoto(png, `${quien} · ${t.nombre} · ${url}`);
      } catch (e) {
        fallos.push(`${t.nombre}: ${(e as Error).message}`);
      }
    }
    if (fallos.length === TAMANOS.length) return `No he podido sacar la foto de ${url} (${fallos.join('; ')}). ¿Está el servidor de la web encendido?`;
    return fallos.length ? `Foto enviada, pero falló ${fallos.join('; ')}.` : `Fotos de ${quien} enviadas a Telegram (ordenador y móvil).`;
  }

  /** Orden del chat: /captura [terminal]. Devuelve la respuesta, o null si no es suya. */
  async comando(texto: string): Promise<string | null> {
    const m = /^\/captura(?:@\w+)?(?:\s+([\s\S]+))?$/i.exec(texto.trim());
    return m ? this.capturaPedida({ terminal: m[1]?.trim() }) : null;
  }
}
