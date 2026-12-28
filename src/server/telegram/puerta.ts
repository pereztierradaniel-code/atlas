// Puerta única de Atlas por Telegram (bot propio, TELEGRAM_ATLAS_*). Long polling con getUpdates:
// sin webhook ni puertos abiertos. Lo que Dani escribe entra en el motor (source 'telegram') y la
// respuesta vuelve por el mismo bot; los permisos pendientes de Atlas y de la Oficina salen con botones
// Permitir/Denegar.
// Solo se atiende el chat configurado: todo lo demás se ignora en silencio. El token nunca se registra.

import type { AtlasChatMessage, AtlasChatState, AtlasPermissionRequest } from '@shared/atlas';
import { descargarArchivoTelegram, enviarFotoTelegram, ErrorTelegram, llamarTelegram, ocultarToken } from './api';
import { TerminalesTelegram, type GestorTg, type OpcionesTerminalesTg } from './terminalesTg';
import { resolveAtlasBot, type TelegramTarget } from './send';
import { ocultarSecretos } from './riesgo';
import { AnimoTelegram } from './animo';
import type { AppContext } from '../context';

/** Lo que la puerta necesita del motor de Atlas (AtlasMotor lo cumple). */
export interface MotorPuerta {
  busy: boolean;
  state(): AtlasChatState;
  subscribe(fn: () => void): () => void;
  /** Con `claude`, contesta Claude en lugar de los modelos gratuitos. */
  send(text: string, source?: NonNullable<AtlasChatMessage['source']>, opciones?: { claude?: boolean }): Promise<string>;
  answer(id: string, allow: boolean): boolean;
}

/** Lo que la puerta necesita de la Oficina para responder los permisos de sus pisos (Office lo cumple). */
export interface OficinaPuerta {
  subscribe(fn: () => void): () => void;
  permisos(): (AtlasPermissionRequest & { piso: string })[];
  responderPermiso(id: string, allow: boolean): boolean;
}

/** Pasa una nota de voz a texto, en el propio PC (LocalVoice lo cumple). */
export interface VozPuerta {
  transcribirNota(audio: Uint8Array): Promise<string>;
}

export interface OpcionesPuerta {
  /** Sin él, las notas de voz se rechazan. */
  voz?: VozPuerta | null;
  /** Cada cuánto se mira si Atlas ya está libre para atender una nota de voz. */
  esperaOcupadoMs?: number;
  oficina?: OficinaPuerta | null;
  /** Espera antes de reintentar un permiso que no se pudo mandar. */
  reintentoPermisoMs?: number;
  fetchImpl?: typeof fetch;
  log?: (texto: string) => void;
  /** Segundos de long polling por llamada. */
  timeoutS?: number;
  /** Espera tras un fallo de red antes de reintentar. */
  esperaFalloMs?: number;
  /** Mensajes más viejos que esto (respecto al arranque) se descartan: no se ejecutan órdenes de ayer. */
  maxEdadS?: number;
  /** Terminales de Personal OS: sus permisos llegan con botones y se pueden pedir fotos de sus webs. */
  terminales?: GestorTg | null;
  opcionesTerminales?: OpcionesTerminalesTg;
  /** Con contexto, pregunta el ánimo a las 10, 15 y 21 h (se revisa cada minuto). */
  animo?: AppContext | null;
}

const TROZO = 4000; // el límite de Telegram es 4096
const MAX_ENTRADA = 4000;
const MAX_NOTA_S = 5 * 60;
const MAX_NOTA_BYTES = 15 * 1024 * 1024;
/** Lo que una nota de voz espera como mucho a que Atlas termine lo anterior. */
const MAX_ESPERA_NOTA_MS = 10 * 60_000;
/** Respuesta a /comandos. Al añadir o quitar una orden, actualízala aquí. */
const AYUDA = `📋 Comandos de Atlas
/comandos — esta lista (también /ayuda)
/captura — foto de la web de una terminal (ordenador y móvil)
/captura nombre — la de esa terminal
/start — comprobar que sigo vivo

💬 Escríbeme normal, por ejemplo:
• ¿Qué tengo hoy?
• ¿Qué tiempo hace?
• Busca en el cerebro lo del hotel
• Envíame el archivo del CV
• ¿Cómo van las terminales?
• Encarga a la Oficina que investigue…
• Llámame a las 7 para…
🎙️ O mándame una nota de voz (hasta 5 minutos).

🔘 Los permisos llegan con botones.

🤖 En el otro bot (Claude Code)
modo auto | modo pc | modo movil | modo movil pro
pendientes — permisos sin responder
si CÓDIGO / no CÓDIGO — responder un permiso`;

interface ChatTg {
  id: number | string;
  type?: string;
}
interface AudioTg {
  file_id: string;
  duration?: number;
  file_size?: number;
}
interface MensajeTg {
  message_id: number;
  date?: number;
  chat?: ChatTg;
  from?: { id: number | string };
  text?: string;
  voice?: AudioTg;
  audio?: AudioTg;
}
interface UpdateTg {
  update_id: number;
  message?: MensajeTg;
  callback_query?: { id: string; from?: { id: number | string }; message?: MensajeTg; data?: string };
}

/**
 * Arranca la puerta si el bot de Atlas está configurado (TELEGRAM_ATLAS_BOT_TOKEN y
 * TELEGRAM_ATLAS_CHAT_ID). Sin él devuelve null y Atlas sigue igual, sin Telegram.
 */
export function montarPuerta(motor: MotorPuerta, env: Record<string, string | undefined> = process.env, opts: OpcionesPuerta = {}): PuertaTelegram | null {
  const bot = resolveAtlasBot(env);
  if (!bot) return null;
  const puerta = new PuertaTelegram(bot, motor, opts);
  puerta.start();
  return puerta;
}

/** Parte un texto en trozos que Telegram acepta. */
export function trocear(texto: string, max = TROZO): string[] {
  const out: string[] = [];
  let resto = texto;
  while (resto.length > max) {
    const corte = resto.lastIndexOf('\n', max);
    const n = corte > max / 2 ? corte : max;
    out.push(resto.slice(0, n));
    resto = resto.slice(n).replace(/^\n/, '');
  }
  if (resto) out.push(resto);
  return out.length ? out : ['(sin respuesta)'];
}

export class PuertaTelegram {
  private readonly fetchImpl: typeof fetch;
  private readonly log: (t: string) => void;
  private readonly timeoutS: number;
  private readonly esperaFalloMs: number;
  private readonly maxEdadS: number;
  private control: AbortController | null = null;
  private bucle: Promise<void> | null = null;
  private offset = 0;
  private inicioS = 0;
  private offMotor: (() => void) | null = null;
  private offOficina: (() => void) | null = null;
  private readonly oficina: OficinaPuerta | null;
  private readonly voz: VozPuerta | null;
  private readonly esperaOcupadoMs: number;
  /** Las notas de voz van de una en una y en orden. */
  private colaNotas: Promise<void> = Promise.resolve();
  private readonly reintentoMs: number;
  private readonly reintentos = new Set<ReturnType<typeof setTimeout>>();
  /** Permisos enviados: clave corta (cabe en callback_data) → permiso y mensaje. */
  private readonly permisos = new Map<number, { id: string; texto: string; messageId: number | null }>();
  private readonly avisados = new Set<string>();
  // Base aleatoria por arranque: tras reiniciar, un botón viejo no aprueba un permiso nuevo.
  private siguiente = 2 + Math.floor(Math.random() * 500_000_000);
  /** Permisos y capturas de las terminales (null sin gestor de terminales). */
  readonly terminales: TerminalesTelegram | null;
  /** Pregunta de ánimo y energía (null sin contexto). */
  readonly animo: AnimoTelegram | null;
  private relojAnimo: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly target: TelegramTarget,
    private readonly motor: MotorPuerta,
    opts: OpcionesPuerta = {},
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.log = opts.log ?? ((t) => console.error(t));
    this.timeoutS = opts.timeoutS ?? 50;
    this.esperaFalloMs = opts.esperaFalloMs ?? 5000;
    this.maxEdadS = opts.maxEdadS ?? 120;
    this.oficina = opts.oficina ?? null;
    this.voz = opts.voz ?? null;
    this.esperaOcupadoMs = opts.esperaOcupadoMs ?? 1000;
    this.reintentoMs = opts.reintentoPermisoMs ?? 10_000;
    this.terminales = opts.terminales
      ? new TerminalesTelegram(
          opts.terminales,
          (metodo, params) => this.llamar(metodo, { ...params, chat_id: this.target.chatId }),
          (png, pie) => enviarFotoTelegram(this.target.token, this.target.chatId, png, pie, this.fetchImpl),
          { log: (t) => this.registrar(t.replace(/^\[telegram-atlas\] /, '')), ...opts.opcionesTerminales },
        )
      : null;
    this.animo = opts.animo ? new AnimoTelegram(opts.animo, (metodo, params) => this.llamar(metodo, { ...params, chat_id: this.target.chatId })) : null;
  }

  get activa(): boolean {
    return this.bucle !== null;
  }

  start(): void {
    if (this.bucle) return;
    this.control = new AbortController();
    this.inicioS = Math.floor(Date.now() / 1000);
    this.offMotor = this.motor.subscribe(() => this.revisarPermisos());
    this.offOficina = this.oficina?.subscribe(() => this.revisarPermisos()) ?? null;
    this.revisarPermisos();
    this.terminales?.start();
    if (this.animo) {
      const revisar = () => void this.animo!.revisar().catch((err) => this.registrar(`No se pudo preguntar el ánimo: ${(err as Error).message}`));
      revisar();
      this.relojAnimo = setInterval(revisar, 60_000);
      this.relojAnimo.unref?.();
    }
    this.bucle = this.sondear(this.control.signal).finally(() => {
      this.offMotor?.();
      this.offMotor = null;
      this.offOficina?.();
      this.offOficina = null;
      this.bucle = null;
    });
  }

  async stop(): Promise<void> {
    this.control?.abort();
    this.terminales?.stop();
    for (const t of this.reintentos) clearTimeout(t);
    this.reintentos.clear();
    if (this.relojAnimo) clearInterval(this.relojAnimo);
    this.relojAnimo = null;
    await this.bucle?.catch(() => undefined);
  }

  private registrar(texto: string): void {
    this.log(`[telegram-atlas] ${ocultarToken(texto, this.target.token)}`);
  }

  private llamar<T>(metodo: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    return llamarTelegram<T>(this.target.token, metodo, params, this.fetchImpl, signal);
  }

  private async sondear(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      let updates: UpdateTg[];
      try {
        updates = await this.llamar<UpdateTg[]>(
          'getUpdates',
          { offset: this.offset, timeout: this.timeoutS, allowed_updates: ['message', 'callback_query'] },
          signal,
        );
      } catch (err) {
        if (signal.aborted) return;
        const status = err instanceof ErrorTelegram ? err.status : undefined;
        if (status === 401 || status === 404) {
          this.registrar('Telegram no acepta el token del bot de Atlas: la puerta se detiene. Revisa TELEGRAM_ATLAS_BOT_TOKEN.');
          return;
        }
        // 409 = otro proceso sondea el mismo bot (o tiene webhook): se espera más.
        this.registrar(`Sondeo fallido: ${(err as Error).message}`);
        await this.esperar(status === 409 ? this.esperaFalloMs * 6 : this.esperaFalloMs, signal);
        continue;
      }
      for (const u of Array.isArray(updates) ? updates : []) {
        if (typeof u?.update_id !== 'number') continue;
        this.offset = Math.max(this.offset, u.update_id + 1);
        try {
          await this.procesar(u);
        } catch (err) {
          this.registrar(`No se pudo atender un mensaje: ${(err as Error).message}`);
        }
      }
    }
  }

  private esperar(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((r) => {
      const t = setTimeout(r, ms);
      signal.addEventListener('abort', () => (clearTimeout(t), r()), { once: true });
    });
  }

  private esDani(chat: ChatTg | undefined, from: { id: number | string } | undefined): boolean {
    if (!chat || String(chat.id) !== this.target.chatId) return false;
    // Solo chat privado: el chat id es el de Dani y quien escribe o pulsa tiene que ser él.
    return String(from?.id) === this.target.chatId;
  }

  private async procesar(u: UpdateTg): Promise<void> {
    if (u.callback_query) return this.boton(u.callback_query);
    const m = u.message;
    if (!m) return;
    if (!this.esDani(m.chat, m.from)) {
      // Se ignora, pero queda en el registro para poder ver un chat id mal puesto (no es secreto).
      this.registrar(`Mensaje ignorado: llega del chat ${m.chat?.id ?? '?'} (${m.chat?.type ?? '?'}) y el configurado es ${JSON.stringify(this.target.chatId)}.`);
      return;
    }
    if (typeof m.date === 'number' && m.date < this.inicioS - this.maxEdadS) return;
    const audio = m.voice ?? m.audio;
    if (audio && this.voz) {
      // Sin esperar: transcribir tarda y mientras hay que seguir recibiendo botones.
      const voz = this.voz;
      this.colaNotas = this.colaNotas.then(() => this.nota(audio, voz)).catch((err) => this.registrar(`No se pudo atender una nota de voz: ${(err as Error).message}`));
      return;
    }
    const texto = typeof m.text === 'string' ? m.text.trim() : '';
    if (!texto) return this.responder(this.voz ? '✍️ Solo texto o notas de voz, Jefe.' : '✍️ Solo texto, Jefe.');
    if (/^\/start(@\w+)?$/.test(texto)) return this.responder('👋 Aquí estoy, Jefe.');
    if (/^\/(comandos|ayuda|help)(@\w+)?$/i.test(texto)) return this.responder(AYUDA);
    if (this.terminales && /^\/captura\b/i.test(texto)) {
      // Sin esperar: una captura tarda unos segundos y mientras hay que seguir recibiendo botones.
      void this.terminales
        .comando(texto)
        .then((r) => (r ? this.responder(r) : undefined))
        .catch((err) => this.registrar(`No se pudo atender ${texto.split(/\s/)[0]}: ${(err as Error).message}`));
      return;
    }
    if (this.motor.busy) return this.responder('⏳ Ocupado. Reescríbeme en un momento.');
    // No se espera aquí: mientras Atlas trabaja hay que seguir recibiendo los botones de permiso.
    void this.motor
      .send(texto.slice(0, MAX_ENTRADA), 'telegram')
      .then(
        (r) => this.responder(r),
        (err) => this.responder(`⚠️ No pude: ${String((err as Error)?.message ?? err).slice(0, 300)}`),
      )
      .catch((err) => this.registrar(`No se pudo enviar la respuesta: ${(err as Error).message}`));
  }

  /** Nota de voz: descargar, transcribir en el PC, enseñar lo entendido y que conteste Claude. */
  private async nota(audio: AudioTg, voz: VozPuerta): Promise<void> {
    if ((audio.duration ?? 0) > MAX_NOTA_S || (audio.file_size ?? 0) > MAX_NOTA_BYTES) return this.responder('✂️ Demasiado larga, Jefe. Hasta 5 minutos.');
    let texto: string;
    try {
      texto = (await voz.transcribirNota(await descargarArchivoTelegram(this.target.token, audio.file_id, MAX_NOTA_BYTES, this.fetchImpl))).trim();
    } catch (err) {
      this.registrar(`Nota de voz sin transcribir: ${(err as Error).message}`);
      return this.responder('⚠️ No he podido escuchar la nota de voz. Escríbemelo o prueba otra vez.');
    }
    if (!texto) return this.responder('🎙️ No he entendido nada, Jefe. Repítemelo.');
    const corta = texto.length > MAX_ENTRADA;
    await this.responder(`🎙️ Entendí: «${texto.slice(0, MAX_ENTRADA)}»${corta ? '\n(Es muy larga: me quedo con esta parte.)' : ''}`);
    const limite = Date.now() + MAX_ESPERA_NOTA_MS;
    while (this.motor.busy) {
      if (this.control?.signal.aborted) return;
      if (Date.now() > limite) return this.responder('⏳ Sigo ocupado. Mándamela otra vez en un rato.');
      await new Promise((r) => setTimeout(r, this.esperaOcupadoMs));
    }
    let respuesta: string;
    try {
      respuesta = await this.motor.send(texto.slice(0, MAX_ENTRADA), 'telegram', { claude: true });
    } catch (err) {
      respuesta = `⚠️ No pude: ${String((err as Error)?.message ?? err).slice(0, 300)}`;
    }
    await this.responder(respuesta);
  }

  private async responder(texto: string): Promise<void> {
    for (const trozo of trocear(texto)) {
      await this.llamar('sendMessage', { chat_id: this.target.chatId, text: trozo, disable_web_page_preview: true });
    }
  }

  /** Permisos pendientes de Atlas y de los pisos de la Oficina (null si ahora no se pueden leer). */
  private pendientes(): { id: string; tool: string; summary: string; piso?: string }[] | null {
    try {
      return [...(this.motor.state().pending ?? []), ...(this.oficina?.permisos() ?? [])];
    } catch {
      return null;
    }
  }

  /** Manda con botones cada permiso pendiente que aún no se haya mandado. */
  private revisarPermisos(): void {
    const pendientes = this.pendientes();
    if (!pendientes) return;
    for (const p of pendientes) {
      if (this.avisados.has(p.id)) continue;
      this.avisados.add(p.id);
      void this.mandarPermiso(p);
    }
    // Los que ya no están pendientes sin haberse pulsado aquí: respondidos en el PC o caducados.
    const vivos = new Set(pendientes.map((p) => p.id));
    for (const id of [...this.avisados]) if (!vivos.has(id)) this.avisados.delete(id);
    for (const [clave, permiso] of [...this.permisos]) {
      if (vivos.has(permiso.id)) continue;
      this.permisos.delete(clave);
      if (permiso.messageId !== null) void this.cerrarMensaje(permiso.messageId, permiso.texto);
    }
  }

  private async mandarPermiso(p: { id: string; tool: string; summary: string; piso?: string }): Promise<void> {
    const clave = this.siguiente++;
    // Una sola frase; si no cabe entera, se dice, para que Dani no apruebe a ciegas.
    const frase = ocultarSecretos(p.summary.replace(/\s+/g, ' ').trim());
    const donde = p.piso ? 'la Oficina' : 'Atlas';
    const vista =
      frase.length > 300
        ? `${frase.slice(0, 200)} … ${frase.slice(-80)} (recortado: míralo en ${donde})`
        : frase.includes('…')
          ? `${frase} (recortado: míralo en ${donde})`
          : frase;
    const texto = p.piso ? `🔐 Jefe, ¿le dejas al piso ${p.piso}? (${p.tool}) ${vista}` : `🔐 Jefe, ¿me dejas? (${p.tool}) ${vista}`;
    const permiso = { id: p.id, texto, messageId: null as number | null };
    this.permisos.set(clave, permiso);
    try {
      const r = await this.llamar<{ message_id?: number } | null>('sendMessage', {
        chat_id: this.target.chatId,
        text: texto,
        reply_markup: { inline_keyboard: [[{ text: 'Permitir', callback_data: `p:${clave}:1` }, { text: 'Denegar', callback_data: `p:${clave}:0` }]] },
      });
      permiso.messageId = typeof r?.message_id === 'number' ? r.message_id : null;
      // Dejó de estar pendiente mientras se enviaba (y no se pulsó aquí).
      if (permiso.messageId !== null && !this.avisados.has(p.id) && !this.permisos.has(clave)) await this.cerrarMensaje(permiso.messageId, texto);
    } catch (err) {
      this.registrar(`No se pudo mandar el permiso: ${(err as Error).message}`);
      this.permisos.delete(clave);
      const t = setTimeout(() => {
        this.reintentos.delete(t);
        this.avisados.delete(p.id);
        this.revisarPermisos();
      }, this.reintentoMs);
      t.unref?.();
      this.reintentos.add(t);
    }
  }

  private async cerrarMensaje(messageId: number, texto: string): Promise<void> {
    await this.llamar('editMessageText', {
      chat_id: this.target.chatId,
      message_id: messageId,
      text: `${texto}\n\nYa no está pendiente (respondido en el PC o caducado).`,
    }).catch(() => undefined);
  }

  private async boton(cq: NonNullable<UpdateTg['callback_query']>): Promise<void> {
    if (!this.esDani(cq.message?.chat, cq.from)) return;
    if (this.terminales && cq.data?.startsWith('t:')) {
      const r = (await this.terminales.boton(cq.data, cq.message?.message_id ?? null)) ?? 'Botón desconocido.';
      await this.llamar('answerCallbackQuery', { callback_query_id: cq.id, text: r.slice(0, 190) });
      return;
    }
    if (this.animo && cq.data?.startsWith('a:')) {
      const r = await this.animo.boton(cq.data, cq.message?.message_id ?? null).catch((err) => `No pude: ${(err as Error).message}`);
      await this.llamar('answerCallbackQuery', { callback_query_id: cq.id, text: r.slice(0, 190) });
      return;
    }
    const m = /^p:(\d{1,9}):([01])$/.exec(cq.data ?? '');
    const clave = m ? Number(m[1]) : NaN;
    const permiso = this.permisos.get(clave);
    const allow = m?.[2] === '1';
    // Se quita antes de responder: responder avisa a la puerta y no debe darlo por «respondido en el PC».
    if (permiso) this.permisos.delete(clave);
    const ok = !!permiso && (this.motor.answer(permiso.id, allow) || !!this.oficina?.responderPermiso(permiso.id, allow));
    await this.llamar('answerCallbackQuery', { callback_query_id: cq.id, text: ok ? (allow ? 'Permitido' : 'Denegado') : 'Ese permiso ya no está pendiente.' });
    if (ok && cq.message) {
      await this.llamar('editMessageText', {
        chat_id: this.target.chatId,
        message_id: cq.message.message_id,
        text: `${permiso!.texto}\n\n${allow ? '✅ Permitido' : '⛔ Denegado'}`,
      });
    }
  }
}
