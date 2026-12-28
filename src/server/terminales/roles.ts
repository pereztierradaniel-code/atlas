// Roles de una terminal de Claude: las fichas de `.claude/agents` de la carpeta donde se abre.
// Se leen con el mismo lector que los especialistas de la Oficina (nombre validado, sin enlaces de archivo).
// Una ficha solo puede dar instrucciones y QUITAR herramientas: nunca da permisos.
// Si su cabecera no se entiende, no es un rol: mejor no arrancar que arrancar sin sus bloqueos.

import type { ModeloRol, RolTerminal } from '@shared/terminales';
import { leerEspecialista, listarEspecialistas, type Especialista } from '../oficina/equipo/especialistas';

export interface FichaRol extends RolTerminal {
  instrucciones: string;
  /** Herramientas que se le bloquean (disallowedTools de la ficha). */
  prohibidas: string[];
  /** Si no es null, las únicas herramientas que se le dejan (tools). */
  permitidas: string[] | null;
  /** La ficha está en `agentes-suplentes` (al reanudar no se cambia de carpeta). */
  deSuplentes: boolean;
}

function modeloDe(e: Especialista): ModeloRol | null {
  const texto = e.modelo ?? /^## Modelo recomendado\s+(\S+)/m.exec(e.instrucciones)?.[1] ?? '';
  return (/^(opus|sonnet|fable|haiku)\b/i.exec(texto)?.[1]?.toLowerCase() as ModeloRol | undefined) ?? null;
}

const puede = (e: Especialista, h: string) => !e.prohibidas.includes(h) && (e.permitidas?.includes(h) ?? true);

const aFicha = (e: Especialista): FichaRol => ({
  nombre: e.nombre,
  descripcion: e.descripcion,
  suplente: e.suplente || /^suplente\b/i.test(e.descripcion),
  modelo: modeloDe(e),
  escribe: puede(e, 'Write') || puede(e, 'Edit'),
  instrucciones: e.instrucciones,
  prohibidas: e.prohibidas,
  permitidas: e.permitidas,
  deSuplentes: e.suplente,
});

export function leerRol(carpeta: string, nombre: string): FichaRol | null {
  const e = leerEspecialista(carpeta, nombre);
  return e?.cabeceraValida ? aFicha(e) : null;
}

/** Para el selector: sin instrucciones, los fijos primero. */
export function listarRoles(carpeta: string): RolTerminal[] {
  return listarEspecialistas(carpeta)
    .filter((e) => e.cabeceraValida)
    .map(aFicha)
    .sort((a, b) => Number(a.suplente) - Number(b.suplente) || a.nombre.localeCompare(b.nombre))
    .map(({ nombre, descripcion, suplente, modelo, escribe }) => ({ nombre, descripcion, suplente, modelo, escribe }));
}
