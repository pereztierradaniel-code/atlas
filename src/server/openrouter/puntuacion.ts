// Puntuación de modelos con datos reales: del catálogo (contexto, herramientas, razonamiento, antigüedad),
// medidos por nosotros (éxito, latencia, fallos de cuota) y de la configuración (favoritos y excluidos).

import { statsVacias, type StatsModelo } from './almacen';
import { coincide, type FiltroCatalogo, type ModeloCatalogo } from './catalogo';

const MES_MS = 30 * 86_400_000;

/** Tamaño en miles de millones de parámetros sacado del id o el nombre («…-550b-a55b» → 550). null si no consta. */
export function tamanoB(m: Pick<ModeloCatalogo, 'id' | 'nombre'>): number | null {
  const nums = [...`${m.id} ${m.nombre}`.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z])/gi)].map((x) => Number(x[1]));
  return nums.length ? Math.max(...nums) : null;
}

export interface Puntuado {
  modelo: ModeloCatalogo;
  puntos: number;
}

export function puntuar(m: ModeloCatalogo, stats: StatsModelo | undefined, filtro: FiltroCatalogo, ahora: number): number {
  const s = stats ?? statsVacias(m.id);
  let p = 0;
  // Catálogo (máx. ~65): contexto hasta 128k, herramientas, razonamiento y novedad.
  p += Math.min(20, (Math.log2(Math.max(m.contexto, 1024) / 1024) / 7) * 20);
  if (m.herramientas) p += 20;
  if (m.razonamiento) p += 10;
  if (m.creado > 0) p += Math.max(0, 15 - ((ahora - m.creado) / MES_MS) * 1.25);
  // Capacidad (máx. 25): tamaño en escala logarítmica (1,7B ≈ 2, 30B ≈ 13, 550B ≈ 25); sin dato, neutro (12).
  const b = tamanoB(m);
  p += b === null ? 12 : Math.max(0, Math.min(25, (Math.log2(Math.max(b, 1)) / Math.log2(600)) * 25));
  // Medido (máx. ~45): tasa de éxito suavizada, latencia media y penalización por cuotas.
  const intentos = s.exitos + s.fallos;
  p += ((s.exitos + 3) / (intentos + 4)) * 30;
  p += s.exitos > 0 ? 15 * (1 - Math.min(1, s.latenciaTotalMs / s.exitos / 30_000)) : 7;
  p -= Math.min(15, s.cuotas * 3);
  // Configuración: los favoritos van siempre por delante.
  if (coincide(filtro.favoritos, m.id)) p += 1000;
  return Math.round(p * 100) / 100;
}

/** Ordena de mayor a menor puntuación; los excluidos no aparecen. */
export function ordenar(modelos: ModeloCatalogo[], stats: StatsModelo[], filtro: FiltroCatalogo, ahora: number): Puntuado[] {
  const porId = new Map(stats.map((s) => [s.modelo, s]));
  return modelos
    .filter((m) => !coincide(filtro.excluidos, m.id))
    .map((m) => ({ modelo: m, puntos: puntuar(m, porId.get(m.id), filtro, ahora) }))
    .sort((a, b) => b.puntos - a.puntos || a.modelo.id.localeCompare(b.modelo.id));
}
