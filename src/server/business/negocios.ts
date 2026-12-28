// Negocios de businessOS: lee el JSON del Dashboard de negocios (solo lectura), le suma el canal de vídeos y monta las series de 30 días.

import { readFileSync, statSync } from 'node:fs';
import { z } from 'zod';
import { NEGOCIO_CANAL, type BusinessCanal, type BusinessNegocio, type BusinessResumen, type MetricaId, type MetricaSerie } from '@shared/business';
import { addDays } from '@shared/time';
import { balanceSeguidores, repartir, seguidoresEn, sumaSabida, type DatosCanal, type DatosRedes } from './redes';

const DIAS = 30;
const MAX_BYTES = 10 * 1024 * 1024;
/** Negocios que aún no están en el Dashboard de negocios. */
const EN_CONSTRUCCION = [{ id: 'startup', nombre: 'Start Up' }];

const id = z.string().min(1).max(64);
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cifra = z.number().finite();
const lista = <T extends z.ZodTypeAny>(item: T) => z.array(item).default([]);

/** Solo los campos que se usan; lo demás del archivo se ignora. */
const datosSchema = z.object({
  demo: z.boolean().default(false),
  negocios: z.array(z.object({ id, nombre: z.string().min(1).max(120) })),
  semanas: lista(z.object({ negocioId: id, red: z.string().max(32), semana: fecha, seguidores: cifra, impresiones: cifra.default(0) })),
  publicaciones: lista(z.object({ negocioId: id, fecha, estado: z.string(), titulo: z.string().default('') })),
  ingresos: lista(z.object({ negocioId: id, mes: z.string().regex(/^\d{4}-\d{2}$/), importe: cifra })),
  horas: lista(z.object({ negocioId: id, fecha, horas: cifra })),
});
type Datos = z.infer<typeof datosSchema>;

function leer(ruta: string): Datos | null {
  try {
    if (statSync(ruta).size > MAX_BYTES) return null;
    const r = datosSchema.safeParse(JSON.parse(readFileSync(ruta, 'utf8')));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

const VACIO: Datos = { demo: false, negocios: [], semanas: [], publicaciones: [], ingresos: [], horas: [] };
const NOMBRE_RED: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };
const DIAS_PUBLICACIONES = 7;
const MAX_LISTA = 6;

const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const redondo = (n: number) => Math.round(n * 10) / 10;
const suyos = <T extends { negocioId: string }>(xs: T[], negocio: string) => xs.filter((x) => x.negocioId === negocio);

/** Redes de un negocio del Dashboard. Las visualizaciones son sus «impresiones» (el alcance cuenta personas, no se puede sumar con vistas). */
function canalNegocio(d: Datos, negocio: string, hoy: string): DatosCanal {
  const semanas = suyos(d.semanas, negocio);
  const publicaciones = suyos(d.publicaciones, negocio).map((p, i) => ({ ...p, id: `${p.fecha}-${i}`, titulo: p.titulo.slice(0, 80) || 'Publicación' }));
  const redes: DatosRedes = {
    // El total semanal se reparte entre sus 7 días.
    vistas: semanas.flatMap((s) => repartir(s.impresiones, addDays(s.semana, 6), 7)),
    seguidores: semanas.map((s) => ({ red: s.red, fecha: s.semana, v: s.seguidores })),
    publicaciones: publicaciones.filter((p) => p.estado === 'publicada').map((p) => p.fecha),
  };
  // Un cero en el Dashboard es una casilla sin rellenar.
  const vistasDe = (red: string) => suma(semanas.filter((s) => s.red === red).map((s) => s.impresiones)) || null;
  const porRed = [...new Set(semanas.map((s) => s.red))].map((red) => ({ red, nombre: NOMBRE_RED[red] ?? red, vistas: vistasDe(red) }));
  const { ahora, ganados } = balanceSeguidores(redes.seguidores, hoy);
  const resumen: BusinessCanal = {
    negocio,
    contenido: 'publicaciones',
    vistas: sumaSabida(porRed.map((r) => r.vistas)),
    redes: porRed,
    seguidores: ahora,
    seguidoresGanados: ganados,
    publicados: publicaciones.length ? redes.publicaciones.length : null,
    subidosSemana: publicaciones.length ? enUltimos(redes.publicaciones, hoy, DIAS_PUBLICACIONES) : null,
    videos: publicaciones
      .filter((p) => p.estado === 'publicada')
      .sort((a, b) => b.fecha.localeCompare(a.fecha))
      .slice(0, MAX_LISTA)
      .map((p) => ({ id: p.id, titulo: p.titulo, fecha: p.fecha, vistas: null })),
    proximos: publicaciones
      .filter((p) => ['pendiente', 'aprobada', 'programada'].includes(p.estado) && p.fecha >= hoy)
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
      .slice(0, MAX_LISTA)
      .map((p) => ({ id: p.id, titulo: p.titulo, fecha: p.fecha, hora: '', estado: p.estado === 'pendiente' ? 'por-aprobar' : 'programado' })),
  };
  return { resumen, redes };
}

const enUltimos = (fechas: string[], hoy: string, dias: number) => fechas.filter((f) => f <= hoy && f > addDays(hoy, -dias)).length;

function metricas(d: Datos, negocio: string, canal: DatosCanal, dias: string[], previos: string[]): Record<MetricaId, MetricaSerie> {
  const hoy = dias.at(-1)!;
  const { resumen, redes } = canal;
  /** `periodo` y `anterior` salen de sumar cada serie. */
  const sumada = (total: number | null, valores: { fecha: string; v: number }[]): MetricaSerie => {
    const m = new Map<string, number>();
    for (const x of valores) m.set(x.fecha, (m.get(x.fecha) ?? 0) + x.v);
    const de = (rango: string[]) => rango.map((f) => m.get(f) ?? 0);
    return montar(total, de(dias), de(previos), suma);
  };
  const montar = (total: number | null, serie: number[], anterior: number[], periodo: (xs: number[]) => number): MetricaSerie => ({
    serie: serie.map(redondo),
    total: total === null ? null : redondo(total),
    periodo: redondo(periodo(serie)),
    anterior: { serie: anterior.map(redondo), total: redondo(periodo(anterior)) },
  });

  const seguidores = (rango: string[]) => rango.map((dia) => suma([...seguidoresEn(redes.seguidores, dia).values()]));
  const horas = suyos(d.horas, negocio).map((h) => ({ fecha: h.fecha, v: h.horas }));
  const horas30 = suma(horas.filter((h) => h.fecha >= dias[0]! && h.fecha <= hoy).map((h) => h.v));

  const ingresos = suyos(d.ingresos, negocio);
  const mes = hoy.slice(0, 7);
  const anteriorMes = addDays(`${mes}-01`, -1).slice(0, 7);
  const dia1 = Math.max(0, dias.indexOf(`${mes}-01`));
  const delMes = (m: string) => suma(ingresos.filter((i) => i.mes === m).map((i) => i.importe));
  const enDia1 = (v: number) => dias.map((_, i) => (i === dia1 ? v : 0));

  return {
    visualizaciones: sumada(resumen.vistas, redes.vistas),
    seguidores: montar(resumen.seguidores, seguidores(dias), seguidores(previos), (xs) => xs.at(-1) ?? 0),
    ingresos: montar(ingresos.length ? delMes(mes) : null, enDia1(delMes(mes)), enDia1(delMes(anteriorMes)), suma),
    publicaciones: sumada(resumen.subidosSemana, redes.publicaciones.map((f) => ({ fecha: f, v: 1 }))),
    horas: sumada(horas.length ? horas30 : null, horas),
  };
}

/** Redes de cada negocio del Dashboard, para la oficina que trabaja con ellas. */
export function canalesNegocios(ruta: string, hoy: string): BusinessCanal[] {
  const d = leer(ruta) ?? VACIO;
  return d.negocios.filter((n) => n.id !== NEGOCIO_CANAL.id).map((n) => canalNegocio(d, n.id, hoy).resumen);
}

/** `canal`: el de vídeos, si la oficina lo lleva. Es un negocio más. */
export function resumenNegocios(ruta: string, hoy: string, canal: DatosCanal | null = null): BusinessResumen {
  const datos = leer(ruta);
  const dias = Array.from({ length: DIAS }, (_, i) => addDays(hoy, i - DIAS + 1));
  const previos = dias.map((f) => addDays(f, -DIAS));
  const base = datos ?? VACIO;
  const negocio = (n: { id: string; nombre: string }, estado: BusinessNegocio['estado']): BusinessNegocio => ({
    id: n.id,
    nombre: n.nombre,
    estado,
    metricas: metricas(base, n.id, canal && n.id === NEGOCIO_CANAL.id ? canal : canalNegocio(base, n.id, hoy), dias, previos),
  });
  const faltan = (ns: { id: string; nombre: string }[]) => ns.filter((n) => !base.negocios.some((x) => x.id === n.id));
  return {
    disponible: !!datos,
    aviso: datos ? null : 'No se pueden leer los datos del Dashboard de negocios.',
    demo: base.demo,
    dias,
    negocios: [
      ...[...base.negocios, ...(canal ? faltan([NEGOCIO_CANAL]) : [])].map((n) => negocio(n, 'activo')),
      ...faltan(EN_CONSTRUCCION).map((n) => negocio(n, 'en-construccion')),
    ],
  };
}
