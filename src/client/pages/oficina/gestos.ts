// Qué gesto hace cada personita según su estado y dónde está (fase 6, parte 4). Sin React: se puede probar.

import type { OfficeWorker, RoomId } from '@shared/oficina';
import { semilla } from './movimiento';

/**
 * reposo: respira tranquila · anda: camina · lleva: lleva el informe en la mano · teclea: escribe en el ordenador ·
 * lee: sostiene un papel · habla: gesticula en la reunión · fuma: cigarrillo · quieto: parada del todo (espera a Dani).
 */
export type Gesto = 'reposo' | 'anda' | 'lleva' | 'teclea' | 'lee' | 'habla' | 'fuma' | 'quieto';

export interface Situacion {
  pose: 'pie' | 'sentado';
  andando: boolean;
  /** Sala en la que está ahora (null = pasillo). */
  zona: RoomId | null;
}

const LEE = /^(lee|revisa|compara|repasa)\b|^guarda el informe de /i;

export function gesto(w: OfficeWorker, s: Situacion): Gesto {
  // El informe viaja con quien va al archivador (w.sala es el destino mientras anda).
  if (s.andando) return w.sala === 'archivador' && w.estado === 'trabajando' ? 'lleva' : 'anda';
  // Permiso pendiente o pregunta: se queda quieta hasta que Dani responda.
  if (w.alerta || w.estado === 'ayuda' || w.estado === 'error') return 'quieto';
  if (s.zona === 'fumadores') return s.pose === 'pie' && semilla(w.id) % 2 === 0 ? 'fuma' : 'reposo';
  if (w.estado !== 'trabajando') return 'reposo';
  if (s.zona === 'archivador') return 'lleva';
  if (s.zona === 'reuniones') return semilla(w.id) % 2 === 0 ? 'habla' : 'lee';
  if (LEE.test(w.actividad)) return 'lee';
  return s.pose === 'sentado' ? 'teclea' : 'reposo';
}

/** «45 s», «3 min 20 s», «1 h 05 min»: el tiempo que lleva alguien en su estado. */
export function duracion(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

const NOMBRE_SALA: Record<RoomId, string> = {
  control: 'Centro de control',
  reuniones: 'Sala de reuniones',
  principal: 'Sala principal',
  archivador: 'Archivador',
  ordenador: 'Ordenador potente',
  fumadores: 'Fumadores',
};

export function nombreSala(id: RoomId): string {
  return NOMBRE_SALA[id];
}
