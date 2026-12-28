// Seleccion del video destacado de YouTube: un video corto y reciente sobre algo que
// pueda mover la economia o, si no hay ninguno, el directo del canal.

import type { Video } from '../types';

export const SHORT_MAX_SEC = 15 * 60;
/** Los «Shorts» (menos de 1 minuto) no cuentan como video corto. */
export const SHORT_MIN_SEC = 60;
export const RECENT_HOURS = 24;

/** Duracion ISO 8601 de YouTube (PT1H2M3S, P0D) en segundos; null si no se entiende. */
export function parseIsoDuration(iso: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso);
  if (!m || iso === 'P' || iso.endsWith('T')) return null;
  const [, d, h, min, s] = m.map((x) => Number(x ?? 0));
  return d! * 86400 + h! * 3600 + min! * 60 + s!;
}

/** Id del video a partir de su URL (watch?v=… o youtu.be/…). */
export function videoIdOf(url: string): string | null {
  return /[?&]v=([\w-]{11})/.exec(url)?.[1] ?? /youtu\.be\/([\w-]{11})/.exec(url)?.[1] ?? null;
}

/** Videos cortos recientes que no son directos, del mas nuevo al mas antiguo. */
export function shortCandidates(videos: Video[], now: Date, maxSec = SHORT_MAX_SEC): Video[] {
  const since = now.getTime() - RECENT_HOURS * 3600_000;
  return videos
    .filter((v) => v.liveStatus === 'none' && v.durationSec !== null && v.durationSec >= SHORT_MIN_SEC && v.durationSec <= maxSec)
    .filter((v) => v.publishedAt !== null && Date.parse(v.publishedAt) >= since)
    .sort((a, b) => Date.parse(b.publishedAt!) - Date.parse(a.publishedAt!));
}

export interface FeaturedVideo {
  url: string;
  /** short = video corto elegido; live = directo; latest = el mas reciente (faltan datos). */
  kind: 'short' | 'live' | 'latest';
  reason: string;
  /** Quien eligio el video corto. */
  by: 'ia' | 'palabras' | null;
  pickedAt: string;
}
