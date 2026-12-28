// Pisos del edificio de la oficina. Un piso = un proyecto, con su carpeta y su sesión de Claude.
// Se generan desde el registro de plantas (`plantas/registro.ts`): añadir un piso = añadir una planta allí.

import { STARTUP_TEAM, type WorkerConfig } from '@shared/oficina';
import { registroPlantas, TOTAL_PLANTAS } from './plantas/registro';

// El equipo vive en los tipos compartidos: el cliente lo usa para la vista previa del dibujo.
export { STARTUP_TEAM, type WorkerConfig };

export interface FloorConfig {
  id: string;
  numero: number;
  nombre: string;
  /** Carpeta del proyecto (donde trabaja Claude). null = piso en obras. */
  cwd: string | null;
  /** Sin sesión todavía: en obras o preparada pero no operativa. */
  enObras: boolean;
  /** Skills que encienden el piso entero (modo completo). Sin barra: se aceptan «/x» y «skill x». */
  triggers: string[];
  /** Equipo del piso. El primero es siempre el coordinador (el propio Claude del piso). */
  equipo: WorkerConfig[];
  /** Orden de la cadena de ideas-negocio (ids del equipo, sin el coordinador). */
  cadena: string[];
  /** Otras formas de nombrar el piso. */
  alias?: string[];
  /** Planta definida pero aún no operativa. */
  preparada?: boolean;
  /** Sin tareas delegadas: solo su chat. */
  soloChat?: boolean;
}

export const TOTAL_FLOORS = TOTAL_PLANTAS;

export function defaultFloors(env: Record<string, string | undefined> = process.env): FloorConfig[] {
  return registroPlantas(env).map((p) => {
    const enObras = !p.operativa || !p.cwd;
    return {
      id: p.id,
      numero: p.numero,
      nombre: p.nombre,
      cwd: enObras ? null : p.cwd,
      enObras,
      triggers: p.triggers,
      equipo: p.equipoBase,
      cadena: p.cadena,
      alias: p.alias,
      preparada: p.preparada,
      ...(p.soloChat ? { soloChat: true } : {}),
    };
  });
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** ¿El mensaje pide una de las skills que encienden el piso? */
export function isFullModeRequest(text: string, triggers: string[]): boolean {
  return triggers.some((t) => new RegExp(`(^|[\\s/])${escape(t)}${/[:-]$/.test(t) ? '' : '(?![\\w-])'}`, 'i').test(text));
}
