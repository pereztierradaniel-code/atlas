// Cifras de redes de un negocio en una forma común: las del canal de vídeos (fotos diarias) y las del Dashboard
// de negocios (totales semanales) acaban aquí, para que businessOS las sume y las dibuje igual.
import type { BusinessCanal } from '@shared/business';
import { addDays } from '@shared/time';

export interface Punto {
  fecha: string;
  v: number;
}

export interface DatosRedes {
  /** Visualizaciones nuevas de cada día. */
  vistas: Punto[];
  /** Total de seguidores apuntado en cada fecha. */
  seguidores: (Punto & { red: string })[];
  /** Día de cada publicación. */
  publicaciones: string[];
}

export interface DatosCanal {
  resumen: BusinessCanal;
  redes: DatosRedes;
}

/** Suma lo que se sabe; null si no se sabe nada. */
export const sumaSabida = (xs: (number | null)[]): number | null => xs.reduce<number | null>((s, x) => (x === null ? s : (s ?? 0) + x), null);

/** Reparte una cantidad entre `n` días seguidos que acaban en `hasta`. */
export const repartir = (cantidad: number, hasta: string, n: number): Punto[] => Array.from({ length: n }, (_, i) => ({ fecha: addDays(hasta, -i), v: cantidad / n }));

/** Último dato de cada red en una fecha. */
export function seguidoresEn(puntos: DatosRedes['seguidores'], dia: string): Map<string, number> {
  const ultimo = new Map<string, Punto>();
  for (const p of puntos) if (p.fecha <= dia && p.fecha >= (ultimo.get(p.red)?.fecha ?? '')) ultimo.set(p.red, p);
  return new Map([...ultimo].map(([red, p]) => [red, p.v]));
}

/** Seguidores de ahora y ganados en 7 días (solo cuentan las redes que ya tenían dato hace una semana). */
export function balanceSeguidores(puntos: DatosRedes['seguidores'], hoy: string): { ahora: number | null; ganados: number | null } {
  const ahora = seguidoresEn(puntos, hoy);
  const antes = seguidoresEn(puntos, addDays(hoy, -7));
  return { ahora: sumaSabida([...ahora.values()]), ganados: sumaSabida([...antes].map(([red, v]) => ahora.get(red)! - v)) };
}
