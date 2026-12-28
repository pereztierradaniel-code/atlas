// Nivel «medio» de un piso: qué pasa sin tarjeta además de lo que ya pasa siempre (leer, web, skills).
// Solo se consulta para lo que iba a preguntar; lo bloqueado (secretos, borrados...) no llega aquí.
// Ante la duda, pregunta.

import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { esSoloLectura } from '../telegram/riesgo';

const ESCRITURA = new Set(['Edit', 'Write', 'NotebookEdit']);
const CONSOLA = new Set(['Bash', 'PowerShell']);
const MEMORIA = /^mcp__plugin_claude-mem_mcp-search__(?:search|timeline|get_observations|work_state_read)$/;

/** Instrucciones que otros agentes obedecen: cambiarlas siempre se pregunta. */
const INSTRUCCIONES = /^(?:CLAUDE(?:\.local)?|AGENTS)\.md$/i;
/** Carpetas ocultas (.claude, .git...), nombres cortos de Windows, flujos alternativos y colas que Windows ignora. */
const tramoSeguro = (t: string) => !t.startsWith('.') && !/[:~]/.test(t) && !/[. ]$/.test(t) && !INSTRUCCIONES.test(t);

/** Destino real de una ruta que quizá no existe todavía; null si pasa por un enlace que no se puede seguir. */
function destinoReal(ruta: string): string | null {
  try {
    return realpathSync.native(ruta);
  } catch {
    try {
      lstatSync(ruta);
      return null;
    } catch {
      const padre = dirname(ruta);
      if (padre === ruta) return null;
      const real = destinoReal(padre);
      return real === null ? null : join(real, ruta.slice(padre.length).replace(/^[\\/]+/, ''));
    }
  }
}

function dentro(ruta: string, raices: string[], cwd: string): boolean {
  const real = destinoReal(resolve(cwd, ruta));
  if (real === null) return false;
  return raices.some((raiz) => {
    const base = destinoReal(resolve(raiz));
    if (base === null) return false;
    const rel = relative(base, real);
    return rel !== '' && !isAbsolute(rel) && rel.split(sep).every(tramoSeguro);
  });
}

export function pasaEnMedio(name: string, input: Record<string, unknown>, raices: string[], cwd: string): boolean {
  if (MEMORIA.test(name)) return true;
  if (CONSOLA.has(name)) return typeof input.command === 'string' && esSoloLectura(input.command);
  if (!ESCRITURA.has(name)) return false;
  const ruta = input.file_path ?? input.notebook_path;
  return typeof ruta === 'string' && ruta !== '' && dentro(ruta, raices, cwd);
}
