// Herramientas «fáciles» de Atlas (las usan los dos motores): buscar, abrir y enviar archivos.
// Permisos: buscar, abrir documentos y mandarle a Dani lo que pide no preguntan. Preguntan abrir algo
// que puede ejecutar código, mandar a otra persona y mandar sin que Dani lo haya pedido.

import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { AppContext } from '../context';
import { cuentaCorreo, enviarCorreo, esDireccion } from '../correo';
import { describeTool, type PermissionDecision } from '../engine/permissions';
import { enviarDocumentoTelegram } from '../telegram/api';
import { resolveAtlasBot } from '../telegram/send';
import { abrirConSistema, buscarArchivos, carpetasPermitidas, contieneClaves, esSeguroDeAbrir, nombreDe, resolverArchivo } from './archivos';

type Entorno = Record<string, string | undefined>;

export interface EntornoArchivos {
  ctx: AppContext;
  env?: Entorno;
  signal?: AbortSignal;
  /** Últimos mensajes reales de Dani (el más nuevo al final): de ellos sale si ha pedido enviar algo. */
  textosDani?: () => string[];
  /** Lo siguiente solo se sustituye en las pruebas. */
  carpetas?: string[];
  abrirRuta?: (ruta: string) => Promise<void>;
  telegramDocumento?: (ruta: string) => Promise<void>;
  correo?: (ruta: string, para: string) => Promise<void>;
}

const MAX_TELEGRAM = 49 * 1024 * 1024;
const MAX_CORREO = 18 * 1024 * 1024; // en base64 ronda los 25 MB que admite Gmail

const str = (v: unknown, max = 1000) => (typeof v === 'string' ? v.slice(0, max).trim() : '');
const envDe = (e: EntornoArchivos): Entorno => e.env ?? process.env;
const carpetasDe = (e: EntornoArchivos) => e.carpetas ?? carpetasPermitidas(e.ctx.config.vaultPath, envDe(e));
const propia = (env: Entorno) => (env.ATLAS_CORREO_PARA ?? env.ATLAS_CORREO_USUARIO ?? '').trim();

function destino(args: Record<string, unknown>, env: Entorno) {
  const canal = args.canal === 'correo' ? 'correo' : 'telegram';
  const mia = propia(env);
  const para = canal === 'correo' ? str(args.para, 200) || mia : '';
  return { canal, para, tercero: canal === 'correo' && para.toLowerCase() !== mia.toLowerCase() };
}

const PIDE_ENVIO = /\b(manda|envia|reenvia)|\bpasa(me|lo|la|melo|mela)\b|\bpor (telegram|correo|e-?mail|mail)\b/;
const CANAL_DICHO = /\b(telegram|correo|e-?mail|mail)\b/g;
// La reserva de Claude recibe un resumen del chat antes del mensaje: solo cuenta lo de después.
const soloDani = (t: string) => t.split('Mensaje de Dani: ').pop()!.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** ¿Lo pidió Dani en sus dos últimos mensajes, y por ese canal (el último que nombró)? */
function haPedidoEnviar(textos: string[], canal: string): boolean {
  const recientes = textos.slice(-2).map(soloDani);
  if (!recientes.some((t) => PIDE_ENVIO.test(t))) return false;
  const dicho = recientes.join(' ').match(CANAL_DICHO)?.pop();
  return !dicho || (dicho === 'telegram' ? 'telegram' : 'correo') === canal;
}

export type PermisoArchivo = (PermissionDecision & { resumen: string }) | null;

export function permisoAbrir(args: Record<string, unknown>, _e: EntornoArchivos): PermisoArchivo {
  const ref = str(args.archivo);
  // Por nombre no hace falta preguntar: al ejecutar, lo que no sea seguro se rechaza y pide la ruta.
  if (!isAbsolute(ref) || esSeguroDeAbrir(ref)) return null;
  return { level: 'ask', resumen: describeTool('mcp__atlas__abrir_archivo', { archivo: ref }) };
}

export function permisoEnviar(args: Record<string, unknown>, e: EntornoArchivos): PermisoArchivo {
  const { canal, para, tercero } = destino(args, envDe(e));
  if (!tercero && haPedidoEnviar(e.textosDani?.() ?? [], canal)) return null;
  return { level: 'ask', resumen: describeTool('mcp__atlas__enviar_archivo', { archivo: str(args.archivo), canal, ...(tercero ? { para } : {}) }) };
}

const elegir = (rutas: string[]) => `Hay varios; pregunta a Dani cuál y usa su ruta completa:\n${rutas.join('\n')}`;

export async function ejecutarBuscar(args: Record<string, unknown>, e: EntornoArchivos): Promise<string> {
  const nombre = str(args.nombre, 200);
  const { rutas, parcial } = await buscarArchivos(nombre, carpetasDe(e), e.signal);
  const aviso = parcial ? '\n(La búsqueda se cortó por tamaño: puede haber más.)' : '';
  return rutas.length ? `${rutas.join('\n')}${aviso}` : `No encuentro nada que se llame «${nombre}». Prueba con menos palabras.${aviso}`;
}

export async function ejecutarAbrir(args: Record<string, unknown>, e: EntornoArchivos): Promise<string> {
  const ref = str(args.archivo);
  const r = await resolverArchivo(ref, carpetasDe(e), e.signal);
  if (r.tipo === 'ninguno') return r.motivo;
  if (r.tipo === 'varios') return elegir(r.rutas);
  if (!esSeguroDeAbrir(r.ruta) && !isAbsolute(ref)) {
    return `«${nombreDe(r.ruta)}» puede ejecutar código. Si Dani quiere abrirlo, vuelve a llamar con su ruta completa: ${r.ruta}`;
  }
  try {
    await (e.abrirRuta ?? abrirConSistema)(r.ruta);
    return `Abierto: ${r.ruta}`;
  } catch (err) {
    return `No he podido abrir ${r.ruta}: ${(err as Error).message}`;
  }
}

export async function ejecutarEnviar(args: Record<string, unknown>, e: EntornoArchivos): Promise<string> {
  const env = envDe(e);
  const ref = str(args.archivo);
  const { canal, para, tercero } = destino(args, env);
  // Lo que sale hacia otra persona tiene que haberse visto entero en la tarjeta.
  if (tercero && !isAbsolute(ref)) return 'Para mandarlo a otra persona usa la ruta completa del archivo (sácala con buscar_archivo).';

  const bot = canal === 'telegram' ? resolveAtlasBot(env) : null;
  const cuenta = canal === 'correo' ? cuentaCorreo(env) : null;
  if (canal === 'telegram' && !e.telegramDocumento && !bot) return 'El bot de Atlas en Telegram no está configurado (TELEGRAM_ATLAS_BOT_TOKEN y TELEGRAM_ATLAS_CHAT_ID).';
  if (canal === 'correo' && !e.correo && !cuenta) {
    return 'El envío por correo no está configurado: Dani tiene que poner ATLAS_CORREO_USUARIO y ATLAS_CORREO_CLAVE (contraseña de aplicación de Gmail) en el .env y reiniciar. Ofrécele Telegram.';
  }
  if (canal === 'correo' && !esDireccion(para)) {
    return cuenta || tercero ? 'La dirección de correo no es válida.' : 'No sé a qué correo mandarlo: falta ATLAS_CORREO_USUARIO en el .env.';
  }

  const r = await resolverArchivo(ref, carpetasDe(e), e.signal);
  if (r.tipo === 'ninguno') return r.motivo;
  if (r.tipo === 'varios') return elegir(r.rutas);
  const nombre = nombreDe(r.ruta);
  try {
    const info = statSync(r.ruta);
    if (!info.isFile()) return `«${nombre}» es una carpeta: solo puedo mandar archivos.`;
    if (info.size > (canal === 'correo' ? MAX_CORREO : MAX_TELEGRAM)) return `«${nombre}» pesa demasiado para ${canal === 'correo' ? 'el correo (18 MB)' : 'Telegram (50 MB)'}.`;
    if (contieneClaves(r.ruta)) return `«${nombre}» tiene dentro algo con forma de clave o token: no lo envío.`;
    if (e.signal?.aborted) return 'Detenido por Dani.';
    if (canal === 'telegram') {
      await (e.telegramDocumento ?? ((p) => enviarDocumentoTelegram(bot!.token, bot!.chatId, readFileSync(p), nombre)))(r.ruta);
      return `Enviado «${nombre}» al Telegram de Dani.`;
    }
    await (e.correo ?? ((p, a) => enviarCorreo(cuenta!, { para: a, asunto: nombre, texto: 'Te lo manda Atlas.', adjunto: { nombre, datos: readFileSync(p) } })))(r.ruta, para);
    return `Enviado «${nombre}» por correo a ${para}.`;
  } catch (err) {
    return `No he podido enviar «${nombre}»: ${(err as Error).message}`;
  }
}

/** Descripciones compartidas por los dos motores. */
export const DESCRIPCIONES = {
  buscar: 'Busca archivos y carpetas por su nombre en el ordenador de Dani (segundo cerebro, Documentos, Descargas, Escritorio, imágenes…). Devuelve rutas completas. Úsala en vez de ejecutar comandos.',
  abrir: 'Abre un archivo o carpeta en el ordenador de Dani con su programa. Pasa el nombre o la ruta completa.',
  enviar:
    'Envía un archivo a Dani por Telegram o por correo (si pide mandarlo a otra persona, canal correo y su dirección en «para»). Pasa el nombre o la ruta completa. No hay otros canales: para WhatsApp u otros, abre su carpeta.',
};
