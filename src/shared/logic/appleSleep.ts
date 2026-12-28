// Sueño desde la app Salud del iPhone (Atajos → «Buscar muestras de salud: Análisis del sueño»).
// Llega una lista de muestras {inicio, fin, fase}; se une la noche principal y se toma la fecha de la mañana.

import { toDateStr } from '../time';

export interface SleepSample {
  start: string;
  end: string;
  value: string;
}

const limpia = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const DORMIDO = new Set(['core', 'deep', 'rem', 'asleep', 'asleepcore', 'asleepdeep', 'asleeprem', 'asleepunspecified', 'nucleo', 'profundo', 'dormido', 'sueno', 'suenoligero', 'ligero', 'light']);
const EN_CAMA = new Set(['inbed', 'encama']);
/** Huecos más cortos que esto (despertares) no parten la noche. */
const HUECO_MAX_MS = 90 * 60_000;

type Iv = [number, number];

function sesiones(ivs: Iv[]): Iv[] {
  const out: Iv[] = [];
  for (const [s, e] of [...ivs].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && s - last[1] <= HUECO_MAX_MS) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export function sleepFromSamples(samples: SleepSample[], tz: string): { date: string; bedTime: string; wakeTime: string; minutes: number } | null {
  const dormido: Iv[] = [];
  const cama: Iv[] = [];
  for (const m of samples) {
    const s = Date.parse(m.start);
    const e = Date.parse(m.end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
    const v = limpia(m.value ?? '');
    if (DORMIDO.has(v)) dormido.push([s, e]);
    else if (EN_CAMA.has(v)) cama.push([s, e]);
  }
  const base = dormido.length ? dormido : cama;
  if (!base.length) return null;
  const noche = sesiones(base).reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
  const wake = new Date(noche[1]);
  return { date: toDateStr(wake, tz), bedTime: new Date(noche[0]).toISOString(), wakeTime: wake.toISOString(), minutes: Math.round((noche[1] - noche[0]) / 60_000) };
}
