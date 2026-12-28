// Una skill encargada como tarea no tiene `entregar_resultado`: hay que deducir de su respuesta si ha
// terminado o si solo le está preguntando algo a Dani (permiso, datos que faltan…).

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Cuánto del final de la respuesta se mira: una pregunta de verdad cierra el mensaje. */
const FINAL = 400;
/** Una petición de permiso ocupa más: lleva para qué, qué hará y su coste. */
const FINAL_PERMISO = 1200;
/** Petición de permiso de las reglas de Dani («**Quiero usar** `skill` · **Para qué:** …»). */
const PERMISO = /\*\*\s*quiero usar\s*:?\s*\*\*/i;
const ACABA_EN_PREGUNTA = /\?[\s*_`»")\]]*$/;
const PIDE = /(?:^|[.!:?,\n]\s*|\*\*)(?:dime|ind[ií]came|p[aá]same|resp[oó]ndeme|responde(?! an? | al )|cont[eé]stame|contesta|conf[ií]rmame|confirma (?:si|que quieres)|elige|necesito (?:que|saber)|cuando me (?:lo )?digas|me falta(?:n)? (?:saber|datos)|si quieres seguir|pega esto)(?![\wáéíóúñ])/i;
/** Marcas que se piden a la skill en las instrucciones del piso: mandan sobre lo que parezca el texto. */
export const MARCA_ESPERA = '[ESPERO RESPUESTA]';
export const MARCA_FIN = '[TAREA TERMINADA]';

/** true si la respuesta termina pidiendo algo a Dani en lugar de entregar un resultado. */
export function pideRespuesta(respuesta: string): boolean {
  const t = respuesta.trim();
  if (PERMISO.test(t.slice(-FINAL_PERMISO))) return true;
  const final = t.slice(-FINAL);
  return ACABA_EN_PREGUNTA.test(final) || PIDE.test(final);
}

/** Lo que dice la marca final: true = espera respuesta, false = ha terminado, null = no la ha puesto. */
export function marcaFinal(respuesta: string): boolean | null {
  const final = respuesta.slice(-FINAL);
  const espera = final.lastIndexOf(MARCA_ESPERA);
  const fin = final.lastIndexOf(MARCA_FIN);
  return espera === fin ? null : espera > fin;
}

export const sinMarca = (respuesta: string) => respuesta.replaceAll(MARCA_ESPERA, '').replaceAll(MARCA_FIN, '').trim();

/** true si en `<piso>/informes` hay un informe creado o cambiado desde `desde` (ms): la skill sí ha entregado. */
export function informeDesde(cwd: string, desde: number): boolean {
  const dir = join(cwd, 'informes');
  if (!existsSync(dir)) return false;
  try {
    return readdirSync(dir, { withFileTypes: true }).some((d) => {
      const archivo = d.isDirectory() ? join(dir, d.name, 'index.html') : /\.(?:md|html)$/i.test(d.name) ? join(dir, d.name) : null;
      return archivo !== null && existsSync(archivo) && statSync(archivo).mtimeMs >= desde;
    });
  } catch {
    return false; // carpeta ilegible: decide el texto
  }
}
