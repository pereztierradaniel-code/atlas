// Oficinas de businessOS: agentes, investigaciones en curso, informes por semana y avisos «Requiere tu atención».

import { NEGOCIO_CANAL, type BusinessAviso, type BusinessOficina, type BusinessOficinas, type BusinessSemanaInformes } from '@shared/business';
import type { OfficeFloorState, OfficeReport, OfficeTask } from '@shared/oficina';
import { addDays } from '@shared/time';
import type { AppContext } from '../context';
import { motivoAyuda } from '../oficina/avisos';
import type { Office } from '../oficina/office';
import { canalesNegocios } from './negocios';
import type { DatosCanal } from './redes';

/** Informes marcados como leídos (`piso:id`). */
export const CLAVE_LEIDOS = 'business.informes-leidos';
const SEMANAS = 4;
/** Un informe sin leer deja de pedir atención a la semana. */
const DIAS_SIN_LEER = 7;

/** Negocio de la tarea que generó cada informe (por su nota del cerebro o su web local). */
function negocioDeInforme(tareas: OfficeTask[]): (r: OfficeReport) => string | null {
  const porRuta = new Map<string, string>();
  for (const t of tareas) {
    if (!t.negocio) continue;
    if (t.nota) porRuta.set(t.nota, t.negocio);
    const carpeta = t.web ? /^informes[\\/]([^\\/]+)[\\/]index\.html$/.exec(t.web)?.[1] : undefined;
    if (carpeta) porRuta.set(`web-${carpeta}`, t.negocio);
  }
  return (r) => porRuta.get(r.nota ?? '') ?? porRuta.get(r.id) ?? null;
}

function porSemanas(informes: OfficeReport[], negocio: (r: OfficeReport) => string | null, hoy: string): BusinessSemanaInformes[] {
  const diaSemana = (new Date(`${hoy}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = lunes
  const lunes = addDays(hoy, -diaSemana);
  return Array.from({ length: SEMANAS }, (_, i) => {
    const desde = addDays(lunes, 7 * (i - SEMANAS + 1));
    const hasta = addDays(desde, 6);
    const mios = informes.filter((r) => r.fecha >= desde && r.fecha <= hasta);
    const porNegocio: Record<string, number> = {};
    for (const r of mios) {
      const n = negocio(r);
      if (n) porNegocio[n] = (porNegocio[n] ?? 0) + 1;
    }
    return { desde, total: mios.length, porNegocio };
  });
}

function investigaciones(office: Office, f: OfficeFloorState, enCurso: OfficeTask[]): BusinessOficina['investigaciones'] {
  const a = f.actividad;
  const lista = enCurso.map((t) => {
    const agentes = office.bus.store.agentesDeTarea(t.id);
    const hechos = agentes.filter((x) => x.estado === 'terminado').length;
    // El avance en vivo del piso manda; sin él, agentes terminados sobre el total.
    const porcentaje = a?.tarea === 'investigacion' ? a.progreso : agentes.length ? Math.round((100 * hechos) / agentes.length) : 0;
    return { tareaId: t.id as string | null, titulo: t.instruccion.slice(0, 160), porcentaje, negocio: t.negocio ?? null };
  });
  // Skills lanzadas desde el chat del piso: no tienen tarea.
  if (a?.tarea && a.tarea !== 'investigacion' && !a.demo && a.progreso < 100) {
    lista.push({ tareaId: null, titulo: a.fase || a.tarea, porcentaje: a.progreso, negocio: null });
  }
  return lista;
}

/** Informe candidato a aviso, con lo justo para agruparlo. */
export interface InformeCandidato {
  id: string;
  ambito: string;
  fecha: string;
  nota: string | null;
  web: string | null;
  documento: string | null;
  leido: boolean;
}

/** Clave de una investigación: el título sin fecha, tildes, signos ni la palabra «web» (sus versiones nota/web/documento comparten clave). */
function claveInforme(ambito: string): string {
  return ambito
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^\d{4}-\d{2}-\d{2}[\s-]*/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && w !== 'web')
    .join(' ');
}

/**
 * Una investigación produce varios archivos (nota, web, documento, a veces en días seguidos): un solo aviso por investigación.
 * Queda la versión más reciente (a igual fecha, el título más completo) con los enlaces de todas; si alguna está leída, no avisa.
 */
export function agruparInformes(informes: InformeCandidato[]): InformeCandidato[] {
  const grupos = new Map<string, InformeCandidato[]>();
  for (const r of informes) {
    const k = claveInforme(r.ambito) || r.id;
    grupos.set(k, [...(grupos.get(k) ?? []), r]);
  }
  const out: InformeCandidato[] = [];
  for (const g of grupos.values()) {
    if (g.some((r) => r.leido)) continue;
    const base = [...g].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.ambito.length - a.ambito.length)[0];
    if (!base) continue;
    out.push({
      ...base,
      nota: base.nota ?? g.find((r) => r.nota)?.nota ?? null,
      web: base.web ?? g.find((r) => r.web)?.web ?? null,
      documento: base.documento ?? g.find((r) => r.documento)?.documento ?? null,
    });
  }
  return out;
}

/** El canal de vídeos que lleva la Oficina (null si ningún piso tiene uno). */
export function canalDeLaOficina(office: Office, hoy: string, tz: string): DatosCanal | null {
  for (const f of office.state().floors) {
    const canal = f.enObras ? null : office.canal(f.id, hoy, tz);
    if (canal) return canal;
  }
  return null;
}

export function estadoOficinas(ctx: AppContext, office: Office, hoy: string): BusinessOficinas {
  const leidos = new Set(ctx.kv.get<string[]>(CLAVE_LEIDOS) ?? []);
  const aprobaciones: BusinessAviso[] = [];
  const informesNuevos: BusinessAviso[] = [];
  const oficinas: BusinessOficina[] = [];

  for (const f of office.state().floors) {
    if (f.enObras) continue;
    const tareas = office.bus.store.tareas({ planta: f.id, limite: 500 });
    const enCurso = tareas.filter((t) => t.estado === 'ejecutando' || t.estado === 'esperando');
    const negocioDe = new Map(tareas.map((t) => [t.id, t.negocio]));
    const informes = office.reports(f.id) ?? [];
    const canal = f.actividad?.demo ? null : office.canal(f.id, hoy, ctx.timeZone());
    // El estudio trabaja siempre para su canal; los demás pisos, para el negocio del encargo.
    const negocioActual = canal ? NEGOCIO_CANAL.id : (enCurso[0]?.negocio ?? null);
    const negocio = negocioDeInforme(tareas);

    oficinas.push({
      id: f.id,
      numero: f.numero,
      nombre: f.nombre,
      demo: !!f.actividad?.demo,
      agentes: (f.actividad?.workers ?? []).map((w) => ({
        id: w.id,
        nombre: w.nombre,
        puesto: w.puesto,
        estado: w.estado,
        tarea: w.tareaTitulo ?? (w.estado === 'descansando' ? null : w.actividad),
        negocio: canal ? NEGOCIO_CANAL.id : w.tareaId ? (negocioDe.get(w.tareaId) ?? null) : null,
      })),
      investigaciones: investigaciones(office, f, enCurso),
      informes: porSemanas(informes, negocio, hoy),
      ...(canal ? { canales: [canal.resumen, ...canalesNegocios(ctx.config.businessDataPath, hoy)] } : {}),
    });

    const pendientes = f.chat?.pending ?? [];
    for (const p of pendientes) {
      aprobaciones.push({ id: `permiso:${p.id}`, tipo: 'aprobacion', piso: f.id, texto: p.summary, at: p.at, negocio: negocioActual });
    }
    if (canal) {
      // En el estudio cada cosa que espera es un aviso, y se resuelve en la sección Vídeos del Dashboard.
      for (const p of f.actividad?.pendientes ?? []) aprobaciones.push({ id: `video:${p.id}`, tipo: 'aprobacion', abre: p.seccion, piso: f.id, texto: p.texto, at: p.at, negocio: NEGOCIO_CANAL.id });
    }
    const ayuda = !canal && !pendientes.length && !f.actividad?.demo ? motivoAyuda(f) : null;
    if (ayuda) aprobaciones.push({ id: `ayuda:${f.id}`, tipo: 'aprobacion', piso: f.id, texto: ayuda, at: ctx.now().toISOString(), negocio: negocioActual });

    const recientes = informes.filter((r) => r.fecha > addDays(hoy, -DIAS_SIN_LEER));
    const porId = new Map(recientes.map((r) => [r.id, r]));
    const candidatos = recientes.map((r) => ({ id: r.id, ambito: r.ambito, fecha: r.fecha, nota: r.nota ?? null, web: r.web ?? null, documento: r.documento ?? null, leido: leidos.has(`${f.id}:${r.id}`) }));
    for (const g of agruparInformes(candidatos)) {
      const r = { ...porId.get(g.id)!, ...g };
      informesNuevos.push({
        id: `informe:${f.id}:${r.id}`,
        tipo: 'informe',
        piso: f.id,
        texto: r.ambito,
        at: r.fecha,
        negocio: negocio(r),
        informeId: r.id,
        nota: r.nota,
        web: r.web,
        documento: r.documento ?? null,
      });
    }
  }
  return { oficinas, avisos: [...aprobaciones, ...informesNuevos] };
}
