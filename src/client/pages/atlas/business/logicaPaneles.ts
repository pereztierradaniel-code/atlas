// businessOS · lógica pura de los paneles (sin React): filtro por negocio, series del gráfico y textos.
import type { BusinessCanal, BusinessOficina, BusinessResumen, MetricaId, MetricaSerie } from '@shared/business';

/** Id de «Todos los negocios» en la lista. */
export const TODOS = 'todos';

export interface MetricaInfo {
  id: MetricaId;
  nombre: string;
  unidad: string;
  /** De qué periodo es la cifra principal. */
  nota: string;
  /** El gráfico la dibuja acumulada (los ingresos llegan de golpe en el día 1 del mes). */
  acumulada?: boolean;
  /** Último dato conocido, no una suma: el eje no empieza en cero. */
  nivel?: boolean;
  decimales?: number;
}

export const METRICAS: MetricaInfo[] = [
  { id: 'visualizaciones', nombre: 'Visualizaciones', unidad: 'vistas', nota: 'en total' },
  { id: 'seguidores', nombre: 'Seguidores', unidad: 'seguidores', nota: 'último dato', nivel: true },
  { id: 'ingresos', nombre: 'Ingresos', unidad: '€', nota: 'este mes', acumulada: true },
  { id: 'publicaciones', nombre: 'Publicado', unidad: 'publicaciones', nota: '7 días', acumulada: true },
  { id: 'horas', nombre: 'Horas', unidad: 'h', nota: '30 días', decimales: 1 },
];
export const infoMetrica = (id: MetricaId): MetricaInfo => METRICAS.find((m) => m.id === id) ?? METRICAS[0]!;

const sumar = (a: number[], b: number[]) => (a.length ? a.map((v, i) => v + (b[i] ?? 0)) : [...b]);
/** Suma lo que se sabe; null solo si no se sabe nada. */
const sumarSabido = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : a + b);

/** Serie de un negocio, o la suma de todos día a día. null si no hay datos o el negocio no existe. */
export function datosMetrica(r: BusinessResumen | null, negocio: string, m: MetricaId): MetricaSerie | null {
  if (!r) return null;
  if (negocio !== TODOS) return r.negocios.find((n) => n.id === negocio)?.metricas[m] ?? null;
  if (!r.negocios.length) return null;
  return r.negocios.reduce<MetricaSerie>(
    (acc, n) => {
      const x = n.metricas[m];
      return {
        serie: sumar(acc.serie, x.serie),
        total: sumarSabido(acc.total, x.total),
        periodo: acc.periodo + x.periodo,
        anterior: { serie: sumar(acc.anterior.serie, x.anterior.serie), total: acc.anterior.total + x.anterior.total },
      };
    },
    { serie: [], total: null, periodo: 0, anterior: { serie: [], total: 0 } },
  );
}

// ───────── Resumen del núcleo ─────────
/** Los informes no son una métrica de los negocios: los cuentan las oficinas, por semanas. */
export type CasillaId = MetricaId | 'informes';
export interface Casilla {
  id: CasillaId;
  nombre: string;
  unidad: string;
  nota: string;
  /** null = nadie lo ha apuntado. */
  total: number | null;
}

/** Lo principal de todas las oficinas para el negocio marcado (con «Todos», la suma). */
export function resumenGeneral(r: BusinessResumen | null, oficinas: readonly BusinessOficina[], negocio: string): Casilla[] {
  const de = (id: MetricaId): Casilla => {
    const { nombre, unidad, nota } = infoMetrica(id);
    return { id, nombre, unidad, nota, total: datosMetrica(r, negocio, id)?.total ?? null };
  };
  const informes = oficinas.flatMap((o) => informesPorSemana(o, negocio)).reduce((a, b) => a + b, 0);
  return [de('visualizaciones'), de('seguidores'), de('ingresos'), { id: 'informes', nombre: 'Informes', unidad: 'informes', nota: '4 semanas', total: informes }, de('publicaciones'), de('horas')];
}

// ───────── Estudio de vídeo ─────────
/** Redes de un negocio o de todos juntos; cada vídeo recuerda de quién es. */
export interface CanalVisto extends Omit<BusinessCanal, 'negocio' | 'videos' | 'proximos'> {
  videos: (BusinessCanal['videos'][number] & { negocio: string })[];
  proximos: (BusinessCanal['proximos'][number] & { negocio: string })[];
}
const MAX_LISTA = 6;

/** Lo que enseña la oficina que lleva las redes para el negocio marcado. null si no hay nada de él. */
export function canalDe(o: BusinessOficina, negocio: string): CanalVisto | null {
  const suyos = (o.canales ?? []).filter((c) => negocio === TODOS || c.negocio === negocio);
  if (!suyos.length) return null;
  const redes = new Map<string, BusinessCanal['redes'][number]>();
  for (const r of suyos.flatMap((c) => c.redes)) redes.set(r.red, { ...r, vistas: sumarSabido(redes.get(r.red)?.vistas ?? null, r.vistas) });
  const suma = (de: (c: BusinessCanal) => number | null) => suyos.map(de).reduce(sumarSabido, null);
  const de = <T,>(lista: (c: BusinessCanal) => T[]) => suyos.flatMap((c) => lista(c).map((x) => ({ ...x, negocio: c.negocio })));
  return {
    // «Publicaciones» solo si otro negocio, además del canal, ha publicado algo.
    contenido: suyos.every((c) => c.contenido === 'videos' || (suyos.length > 1 && !c.publicados)) ? 'videos' : 'publicaciones',
    vistas: suma((c) => c.vistas),
    redes: [...redes.values()],
    seguidores: suma((c) => c.seguidores),
    seguidoresGanados: suma((c) => c.seguidoresGanados),
    publicados: suma((c) => c.publicados),
    subidosSemana: suma((c) => c.subidosSemana),
    videos: de((c) => c.videos).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, MAX_LISTA),
    proximos: de((c) => c.proximos).sort((a, b) => `${a.fecha} ${a.hora}`.localeCompare(`${b.fecha} ${b.hora}`)).slice(0, MAX_LISTA),
  };
}

/** % frente al mes anterior, redondeado. null si el mes anterior fue cero. */
export function variacion(total: number, anterior: number): number | null {
  if (!anterior) return null;
  return Math.round(((total - anterior) / Math.abs(anterior)) * 100);
}

export function acumulada(xs: number[]): number[] {
  let s = 0;
  return xs.map((v) => (s += v));
}

/** Mezcla `a` → `b` en `t` (0-1). Con largos distintos no se puede mezclar: devuelve `b`. */
export function interpolar(a: number[], b: number[], t: number): number[] {
  if (a.length !== b.length) return [...b];
  return b.map((v, i) => a[i]! + (v - a[i]!) * t);
}

/** Rango del eje Y para todas las series que se dibujan juntas. */
export function escalaY(series: number[][], m: MetricaId): { min: number; max: number } {
  const xs = series.flat();
  const hi = xs.length ? Math.max(...xs) : 0;
  if (infoMetrica(m).nivel && xs.length) {
    const lo = Math.min(...xs);
    const span = hi - lo || Math.max(1, hi * 0.05);
    return { min: Math.max(0, lo - span * 0.35), max: hi + span * 0.25 };
  }
  return { min: 0, max: hi > 0 ? Math.round(hi * 1.12 * 100) / 100 : 1 };
}

/** Lo que pertenece al negocio elegido (con «Todos», todo). */
export function delNegocio<T extends { negocio: string | null }>(xs: readonly T[], negocio: string): T[] {
  return negocio === TODOS ? [...xs] : xs.filter((x) => x.negocio === negocio);
}

/** Informes entregados en cada una de las últimas semanas (la actual al final). */
export function informesPorSemana(o: BusinessOficina, negocio: string): number[] {
  return o.informes.map((s) => (negocio === TODOS ? s.total : (s.porNegocio[negocio] ?? 0)));
}

export function formatoMetrica(v: number, m: CasillaId): string {
  const d = m === 'informes' ? 0 : (infoMetrica(m).decimales ?? 0);
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: d, minimumFractionDigits: d, useGrouping: true }).format(v);
}

/** «ahora», «hace 20 min», «hace 3 h», «ayer», «hace 2 días». */
export function haceCuanto(iso: string, ahora = Date.now()): string {
  const s = Math.max(0, (ahora - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(s) || s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86_400) return `hace ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? 'ayer' : `hace ${d} días`;
}

/** «10 dic». */
export const diaCorto = (fecha: string): string => new Date(`${fecha}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');

/** «Hoy 12:00», «Mañana 13:00», «25 dic 18:00». */
export function cuandoSale(fecha: string, hora: string, ahora = new Date()): string {
  const hoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), 12);
  const dias = Math.round((new Date(`${fecha}T12:00:00`).getTime() - hoy.getTime()) / 86_400_000);
  return `${dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : diaCorto(fecha)} ${hora}`.trim();
}

const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'en']);
/** Dos letras para el avatar: iniciales de las palabras con contenido, o las dos primeras letras. */
export function iniciales(nombre: string): string {
  const ps = nombre.trim().split(/\s+/).filter((p) => p && !VACIAS.has(p.toLowerCase()));
  const s = ps.length >= 2 ? ps[0]![0]! + ps[1]![0]! : (ps[0] ?? '?').slice(0, 2);
  return s.toUpperCase();
}
