// Permisos del código del iPhone: cada área se puede apagar desde Ajustes › iPhone.
// Un código guardado antes de existir los permisos los tiene todos (compatibilidad).

import { z } from 'zod';

export const PERMISOS = ['resumen', 'daily', 'sueno', 'comida', 'saldo', 'movimientos', 'gimnasio'] as const;
export type Permiso = (typeof PERMISOS)[number];
export type Permisos = Record<Permiso, boolean>;

export const TODOS: Permisos = Object.fromEntries(PERMISOS.map((p) => [p, true])) as Permisos;

/** Completa con «true» los permisos que falten (registros antiguos o permisos nuevos). */
export function normalizar(p: Partial<Permisos> | undefined | null): Permisos {
  const out = { ...TODOS };
  for (const k of PERMISOS) if (typeof p?.[k] === 'boolean') out[k] = p[k]!;
  return out;
}

export const permisosSchema = z
  .object({ permisos: z.object(Object.fromEntries(PERMISOS.map((p) => [p, z.boolean().optional()])) as Record<Permiso, z.ZodOptional<z.ZodBoolean>>).strict() })
  .strict();
