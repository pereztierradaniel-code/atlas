// Plan de subagentes que propone el coordinador con `lanzar_equipo`. Aquí solo se valida: máximo de
// agentes, ids únicos, dependencias que existen, sin ciclos y solo modelos permitidos (P10).

import { z } from 'zod';
import { NOMBRE_ESPECIALISTA } from './especialistas';

export const MAX_AGENTES_POR_DEFECTO = 8;

/** Modelos de Claude permitidos para subagentes (alias del Agent SDK). */
export const MODELOS_CLAUDE = { 'claude-haiku': 'haiku', 'claude-sonnet': 'sonnet', 'claude-opus': 'opus' } as const;
export type ModeloClaude = keyof typeof MODELOS_CLAUDE;

export const HERRAMIENTAS_PERMITIDAS = ['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob'] as const;

export const subtareaSchema = z.object({
  id: z.string().trim().regex(/^[\w-]{1,40}$/, 'id: letras, números, «-» o «_» (máx. 40)'),
  rol: z.string().trim().min(1).max(80),
  puesto: z.string().trim().max(80).optional(),
  modelo: z.string().trim().min(1).max(120),
  instruccion: z.string().trim().min(1).max(8000),
  depende_de: z.array(z.string().trim()).max(8).default([]),
  herramientas: z.array(z.enum(HERRAMIENTAS_PERMITIDAS)).max(HERRAMIENTAS_PERMITIDAS.length).default([]),
  skill: z.string().trim().regex(/^[\w:.-]{1,80}$/).optional(),
  especialista: z.string().trim().regex(NOMBRE_ESPECIALISTA).optional(),
});

export type Subtarea = z.infer<typeof subtareaSchema>;

/** ¿Es un id de OpenRouter gratuito? Por defecto: termina en «:free» y no es un repartidor `openrouter/*`. */
export type EsGratuitoFn = (id: string) => boolean;
export const esGratuitoPorDefecto: EsGratuitoFn = (id) => /:free$/.test(id) && !id.startsWith('openrouter/');

export type TipoModelo = { tipo: 'claude'; alias: (typeof MODELOS_CLAUDE)[ModeloClaude] } | { tipo: 'openrouter'; id: 'auto' | string };

/** Traduce el modelo del plan. null = no permitido. */
export function tipoModelo(modelo: string, esGratuito: EsGratuitoFn = esGratuitoPorDefecto): TipoModelo | null {
  if (modelo in MODELOS_CLAUDE) return { tipo: 'claude', alias: MODELOS_CLAUDE[modelo as ModeloClaude] };
  if (modelo === 'or:auto') return { tipo: 'openrouter', id: 'auto' };
  if (modelo.startsWith('or:')) {
    const id = modelo.slice(3);
    return id && esGratuito(id) ? { tipo: 'openrouter', id } : null;
  }
  return null;
}

export interface OpcionesValidacion {
  maxAgentes?: number;
  esGratuito?: EsGratuitoFn;
}

export type ResultadoValidacion = { ok: true; plan: Subtarea[]; orden: string[] } | { ok: false; errores: string[] };

/** Valida el plan completo. `orden` es un orden topológico (dependencias antes). */
export function validarPlan(entrada: unknown, o: OpcionesValidacion = {}): ResultadoValidacion {
  const max = o.maxAgentes ?? MAX_AGENTES_POR_DEFECTO;
  const lista = z.array(subtareaSchema).min(1, 'el plan está vacío').safeParse(entrada);
  if (!lista.success) return { ok: false, errores: lista.error.issues.map((i) => `${i.path.join('.') || 'plan'}: ${i.message}`) };
  const plan = lista.data;
  const errores: string[] = [];
  if (plan.length > max) errores.push(`el plan tiene ${plan.length} agentes y el máximo es ${max}`);
  const ids = new Set<string>();
  for (const s of plan) {
    if (ids.has(s.id)) errores.push(`id repetido: ${s.id}`);
    ids.add(s.id);
    if (!tipoModelo(s.modelo, o.esGratuito)) {
      errores.push(`${s.id}: modelo no permitido «${s.modelo}» (solo claude-haiku, claude-sonnet, claude-opus, or:auto u or:<id gratuito>)`);
    }
  }
  for (const s of plan) {
    for (const d of s.depende_de) {
      if (d === s.id) errores.push(`${s.id}: depende de sí mismo`);
      else if (!ids.has(d)) errores.push(`${s.id}: depende de «${d}», que no está en el plan`);
    }
  }
  if (errores.length) return { ok: false, errores };
  const orden = ordenTopologico(plan);
  if (!orden) return { ok: false, errores: ['las dependencias forman un ciclo'] };
  return { ok: true, plan, orden };
}

/** Kahn: null si hay ciclo. */
function ordenTopologico(plan: Subtarea[]): string[] | null {
  const pendientes = new Map(plan.map((s) => [s.id, new Set(s.depende_de)]));
  const orden: string[] = [];
  while (pendientes.size) {
    const listos = [...pendientes].filter(([, deps]) => deps.size === 0).map(([id]) => id);
    if (!listos.length) return null;
    for (const id of listos) {
      pendientes.delete(id);
      orden.push(id);
      for (const deps of pendientes.values()) deps.delete(id);
    }
  }
  return orden;
}
