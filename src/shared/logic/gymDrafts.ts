// Series de una sesión de gimnasio tal y como se ven en pantalla: lo guardado, lo que toca según
// la rutina y lo que Dani ha escrito y aún no ha guardado.

import type { PlannedSet, RoutineExercise, SetLog } from '../types';
import { plannedSets } from './gym';

export interface Borrador {
  key: string;
  sessionId: string;
  exerciseId: string;
  setNumber: number;
  reps: string;
  weight: string;
  warmup?: PlannedSet['warmup'];
  label?: string | null;
  /** Escrito por Dani y sin guardar: no se pisa con el plan ni con el servidor. */
  tocada?: boolean;
  saved?: SetLog;
}

export interface Contexto {
  sessionId: string;
  saved: SetLog[];
  plan: RoutineExercise[];
  /** Ejercicios (`id`) o series (`id#numero`) quitados de esta sesión. */
  quitados: string[];
}

const hueco = (d: { exerciseId: string; setNumber: number }) => `${d.exerciseId}#${d.setNumber}`;

export function mezclarBorradores(prev: Borrador[], { sessionId, saved, plan, quitados }: Contexto): Borrador[] {
  const mias = prev.filter((p) => p.sessionId === sessionId);
  const anterior = new Map(mias.map((p) => [hueco(p), p]));
  const planPorHueco = new Map(plan.flatMap((re) => plannedSets(re).map((p) => [hueco({ exerciseId: re.exerciseId, setNumber: p.setNumber }), p])));
  const fuera = (d: { exerciseId: string; setNumber: number }) => quitados.includes(d.exerciseId) || quitados.includes(hueco(d));

  const guardadas: Borrador[] = saved.map((s) => {
    const p = planPorHueco.get(hueco(s));
    const a = anterior.get(hueco(s));
    return {
      key: s.id,
      sessionId,
      exerciseId: s.exerciseId,
      setNumber: s.setNumber,
      reps: a?.tocada ? a.reps : String(s.reps),
      weight: a?.tocada ? a.weight : String(s.weight),
      warmup: p?.warmup ?? false,
      label: p?.label ?? null,
      tocada: a?.tocada,
      saved: s,
    };
  });
  const ocupados = new Set(guardadas.map(hueco));

  const delPlan: Borrador[] = [];
  for (const re of plan) {
    for (const p of plannedSets(re)) {
      const id = { exerciseId: re.exerciseId, setNumber: p.setNumber };
      if (ocupados.has(hueco(id)) || fuera(id)) continue;
      const a = anterior.get(hueco(id));
      delPlan.push(
        a && !a.saved && a.tocada
          ? { ...a, warmup: p.warmup, label: p.label }
          : { key: `${sessionId}-${hueco(id)}`, sessionId, ...id, reps: String(p.reps), weight: p.weight === null ? '' : String(p.weight), warmup: p.warmup, label: p.label },
      );
    }
  }
  for (const d of delPlan) ocupados.add(hueco(d));

  const extra = mias.filter((p) => !p.saved && !ocupados.has(hueco(p)) && !fuera(p));
  return [...guardadas, ...delPlan, ...extra].sort((a, b) => a.exerciseId.localeCompare(b.exerciseId) || a.setNumber - b.setNumber);
}

/** Número escrito en una casilla (admite coma); null si está vacía y NaN si no es un número. */
export function leerNumero(texto: string): number | null {
  const t = texto.trim().replace(',', '.');
  if (!t) return null;
  return Number(t);
}

export type SerieValida = { reps: number; weight: number; sinPeso: boolean } | { error: string };

export function validarSerie(repsTexto: string, pesoTexto: string): SerieValida {
  const reps = leerNumero(repsTexto);
  const peso = leerNumero(pesoTexto);
  if (reps === null) return { error: 'Escribe las repeticiones' };
  if (!Number.isInteger(reps)) return { error: Number.isFinite(reps) ? 'Las repeticiones van sin decimales' : 'Repeticiones no válidas' };
  if (reps < 1 || reps > 200) return { error: 'Las repeticiones van de 1 a 200' };
  if (peso !== null && (!Number.isFinite(peso) || peso < 0 || peso > 1000)) return { error: 'El peso va de 0 a 1000 kg' };
  return { reps, weight: peso ?? 0, sinPeso: peso === null };
}
