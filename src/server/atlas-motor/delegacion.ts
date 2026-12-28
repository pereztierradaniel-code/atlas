// Delegación de Atlas en las plantas de la oficina.
// `resolverPlanta` compara de forma determinista con los alias del mensaje REAL de Dani, nunca con lo que
// proponga el modelo: si Dani no nombró una planta, no se delega.

import { registroPlantas, type PlantaDef } from '../oficina/plantas/registro';

/** Lo que Atlas responde, literalmente, cuando Dani no ha dicho a qué planta delegar. */
export const PREGUNTA_PLANTA = '¿A qué planta o departamento de la App Oficina quieres que delegue esta tarea?';

export interface PlantaResuelta {
  /** Id de la planta (el piso 1 es `startup`). */
  planta: string;
  numero: number;
  nombre: string;
  operativa: boolean;
  /** Solo si no está operativa: la frase para Dani. */
  mensaje?: string;
}

/** Por qué una planta de solo chat no acepta encargos. */
export function mensajeSoloChat(p: Pick<PlantaDef, 'numero' | 'nombre'>): string {
  return `La planta ${p.numero} (${p.nombre}) trabaja sola y no recibe encargos. Las ideas y las aprobaciones van en la sección Vídeos del dashboard de negocios.`;
}

/** Minúsculas y sin tildes (la «ñ» se queda como «n», igual en el texto y en los alias). */
function normalizar(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function escapar(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Alias como palabra completa: «piso 1» no casa con «piso 10» ni «rutinas» con «rutinasx». */
function patron(alias: string): RegExp {
  const cuerpo = normalizar(alias).trim().split(/\s+/).map(escapar).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${cuerpo}(?![\\p{L}\\p{N}])`, 'u');
}

/**
 * ¿Qué planta nombró Dani en su mensaje? null si no nombró ninguna.
 * Si nombra varias, gana la que aparece antes en el texto (a igual posición, el alias más largo).
 */
export function resolverPlanta(textoDeDani: string, plantas: PlantaDef[] = registroPlantas()): PlantaResuelta | null {
  const texto = normalizar(textoDeDani ?? '');
  if (!texto.trim()) return null;
  let mejor: { p: PlantaDef; pos: number; largo: number } | null = null;
  for (const p of plantas) {
    for (const alias of p.alias) {
      const m = patron(alias).exec(texto);
      if (!m) continue;
      const largo = m[0].length;
      if (!mejor || m.index < mejor.pos || (m.index === mejor.pos && largo > mejor.largo)) mejor = { p, pos: m.index, largo };
    }
  }
  if (!mejor) return null;
  const { p } = mejor;
  if (p.soloChat) return { planta: p.id, numero: p.numero, nombre: p.nombre, operativa: false, mensaje: mensajeSoloChat(p) };
  if (p.operativa) return { planta: p.id, numero: p.numero, nombre: p.nombre, operativa: true };
  const mensaje = p.preparada
    ? `La planta ${p.numero} (${p.nombre}) aún no está operativa.`
    : `El piso ${p.numero} está en obras: aún no está operativa.`;
  return { planta: p.id, numero: p.numero, nombre: p.nombre, operativa: false, mensaje };
}

/** A partir de esta longitud, un mensaje que nombra una planta se trata como un prompt pegado para delegar. */
export const MIN_ENCARGO_LARGO = 280;

// Verbos de encargo en imperativo: dile, pásale, mándalo, encárgale, delega, envíale, pídele…
// «pasa», «pide» y «ordena» solos no cuentan («¿qué le pasa al piso 1?» es una pregunta).
const VERBO_ENCARGO =
  /(?<![\p{L}\p{N}])(di(le|les)?|decir(le|les)?|digale|pasa(le|les|lo|la|selo|sela)|manda(le|les|lo|la|selo|sela)?|envia(le|les|lo|la|selo|sela)?|encarga(le|les|lo|la|selo|sela)?|delega(le|les|lo|la)?|encomienda(le|les|lo|la)?|pide(le|les)|ordena(le|les))(?![\p{L}\p{N}])/u;
// Orden en subjuntivo al principio: «Que la planta de investigación revise…», «que lo haga el piso 1».
const QUE_ORDEN = /^que\s+(el|la|los|las|lo|le|les)\s/u;
// Lo que va antes de «:» o «,» al principio; cuenta solo si eso mismo nombra una planta («Piso 1: resume X»).
const PREFIJO = /^([^:,]{1,40})[:,]/u;

/**
 * ¿Es un encargo para la planta (y no una pregunta sobre ella)? Criterio determinista, sin modelo:
 * 1. Lleva un verbo de encargo (dile, pásale, mándalo, encárgale, delega…), aunque tenga signos de pregunta.
 * 2. O empieza con una orden en subjuntivo («Que la planta… revise»).
 * 3. O es largo (≥ MIN_ENCARGO_LARGO caracteres): un prompt pegado.
 * 4. O empieza por una planta seguida de «:» o «,» («Piso 1: resume X») y no es una pregunta
 *    («Nota: el piso 1 va lento» no cuenta: el prefijo no es una planta).
 * Lo demás («¿qué hace el piso 1?», «cómo va investigación») lo contesta el modelo.
 */
export function esEncargo(textoDeDani: string, plantas: PlantaDef[] = registroPlantas()): boolean {
  const texto = normalizar(textoDeDani ?? '').trim();
  if (!texto) return false;
  const inicio = texto.replace(/^[¿¡\s]+/u, '');
  if (VERBO_ENCARGO.test(texto) || QUE_ORDEN.test(inicio)) return true;
  if (texto.length >= MIN_ENCARGO_LARGO) return true;
  if (/[¿?]/u.test(texto)) return false;
  const prefijo = PREFIJO.exec(inicio)?.[1];
  return !!prefijo && resolverPlanta(prefijo, plantas) !== null;
}

// Tareas fáciles que Atlas hace él mismo: buscar, abrir o mandar un archivo.
const VERBO_ARCHIVO = /(?<![\p{L}])(busca(me|r)?|encuentra(me)?|localiza(me)?|abre(me|lo|la)?|abrir|abras|manda(me|r)?(lo|la)?|envia(me|r)?(lo|la)?|pasa(me)(lo|la)?|donde (esta|tengo))(?![\p{L}])/u;
const COSA_ARCHIVO =
  /(?<![\p{L}])(archivos?|ficheros?|documentos?|pdf|word|excel|fotos?|imagen(es)?|videos?|carpetas?|certificados?|titulo|diploma|factura|curriculum|cv|nota|segundo cerebro|ordenador|portatil|descargas|escritorio|telegram|correo|email|mail)(?![\p{L}])|\.[a-z0-9]{2,5}(?![\p{L}\p{N}])|(manda|envia|pasa)me(lo|la)(?![\p{L}])/u;
// Si Dani nombra la oficina o usa un verbo de delegar, manda la delegación normal.
const PIDE_OFICINA = /(?<![\p{L}])(oficina|piso|planta|departamento|delega\w*|encarga\w*|encomienda\w*|dile|diles|pidele|pideles|mandale|enviale|pasale|investiga\w*|internet)(?![\p{L}])/u;

/** ¿Es «búscame / ábreme / mándame tal archivo»? Eso no se delega nunca. */
export function esPeticionDeArchivo(textoDeDani: string): boolean {
  const texto = normalizar(textoDeDani ?? '').trim();
  if (!texto || texto.length >= MIN_ENCARGO_LARGO || PIDE_OFICINA.test(texto)) return false;
  return VERBO_ARCHIVO.test(texto) && COSA_ARCHIVO.test(texto);
}
