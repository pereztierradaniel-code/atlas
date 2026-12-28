// Duración al completar una tarea (rediseño 2026-12, DISENO §4): crea un registro de tiempo
// que termina ahora. Botones rápidos u «otra» de 1 a 720 minutos.

import { z } from 'zod';

export const DURACIONES = [15, 30, 45, 60, 90, 120] as const;
export const durationSchema = z.object({ minutes: z.number().int('Minutos enteros').min(1, 'Mínimo 1 minuto').max(720, 'Máximo 12 horas') });

export function durationInterval(minutes: number, now: number): { start: string; end: string } {
  return { start: new Date(now - minutes * 60_000).toISOString(), end: new Date(now).toISOString() };
}

export function etiquetaDuracion(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m}` : `${h} h`;
}
