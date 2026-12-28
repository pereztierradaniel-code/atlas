// Piso 4, «Estudio de vídeo»: enseña lo que hace de verdad la fábrica de vídeos (proyecto videos-redes).
// El trabajo lo lanza el vigilante de ese proyecto; aquí solo se leen sus archivos. NUNCA se escribe en ellos:
// se aprueba en la sección Vídeos del dashboard de negocios.

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ESTUDIO_TEAM, type PendienteEstudio, type FloorActivity, type OfficeWorker } from '@shared/oficina';
import type { FuenteActividad } from '../office';
import type { DatosCanal } from '../../business/redes';
import { redesCanal, resumenCanal } from './estudio-canal';
import { lista, obj, REDES, type Obj } from './estudio-datos';

/** Un paso apuntado hace más de esto es de un proceso que murió sin borrarlo (el más largo tiene tope de 60 min). */
const PASO_CADUCA_MS = 75 * 60_000;
const CADA_MS = 10_000;

const texto = (x: unknown) => (typeof x === 'string' ? x.slice(0, 80) : '');

/** Paso de `datos/progreso.json` → quién lo hace, qué dice y cuánto lleva la barra. */
const PASOS: Record<string, { id: string; hace: string; fase: string; pct: number; conTitulo?: boolean }> = {
  plan: { id: 'coordinador', hace: 'Prepara la semana', fase: 'Plan de la semana', pct: 50 },
  radar: { id: 'cazatendencias', hace: 'Busca vídeos que se han disparado', fase: 'Radar de tendencias', pct: 50 },
  guion: { id: 'guion', hace: 'Escribe ganchos y guion', fase: 'Guion', pct: 50 },
  cambios: { id: 'guion', hace: 'Aplica los cambios que pediste', fase: 'Cambios', pct: 50 },
  voz: { id: 'sonido', hace: 'Graba la voz de', fase: 'Vídeo · 1/4 voz', pct: 10, conTitulo: true },
  video: { id: 'arte', hace: 'Diseña los planos de', fase: 'Vídeo · 2/4 planos', pct: 30, conTitulo: true },
  planos: { id: 'arte', hace: 'Revisa los planos de', fase: 'Vídeo · 3/4 prueba de planos', pct: 50, conTitulo: true },
  montaje: { id: 'sonido', hace: 'Graba y monta', fase: 'Vídeo · 4/4 grabación y montaje', pct: 75, conTitulo: true },
};

/** Estado de una pieza en el que hace falta Dani → quién se lo pide. */
const ESPERAN: Record<string, { id: string; pide: string }> = {
  elegir_idea: { id: 'guion', pide: 'Elige la idea de' },
  guion_borrador: { id: 'guion', pide: 'Aprueba gancho y guion de' },
  video_listo: { id: 'sonido', pide: 'Mira y aprueba el vídeo' },
  error: { id: 'coordinador', pide: 'Se ha parado' },
};

export function actividadEstudio(canal: unknown, progreso: unknown, ahora: Date): FloorActivity {
  const c = obj(canal);
  const piezas = lista(c.piezas);
  const titulo = (p: Obj | undefined) => (p ? `«${texto(p.titulo) || texto(p.id)}»` : 'un vídeo');
  const desde = ahora.toISOString();
  const workers = new Map<string, OfficeWorker>(
    ESTUDIO_TEAM.map((t) => [t.id, { ...t, sala: 'principal', estado: 'descansando', actividad: 'Descansa', paso: null, desde, acciones: [], alerta: false, temporal: false }]),
  );
  const pon = (id: string, cambios: Partial<OfficeWorker>) => workers.set(id, { ...workers.get(id)!, ...cambios });

  const p = obj(progreso);
  const inicio = Date.parse(String(p.desde));
  const paso = Object.hasOwn(PASOS, String(p.paso)) && ahora.getTime() - inicio < PASO_CADUCA_MS ? PASOS[String(p.paso)]! : null;
  if (paso) {
    const actividad = paso.conTitulo ? `${paso.hace} ${titulo(piezas.find((x) => x.id === p.pieza))}` : paso.hace;
    pon(paso.id, { estado: 'trabajando', actividad, paso: paso.fase, desde: String(p.desde) });
  }

  // Lo que espera a Dani manda sobre el trabajo en curso. Si hay varias cosas, se cuentan todas en `acciones`.
  const pendientes: PendienteEstudio[] = [];
  const pedir = (id: string, actividad: string, cuando: unknown, clave: string, tipo: PendienteEstudio['tipo'], seccion: PendienteEstudio['seccion'] = 'aprobar') => {
    pendientes.push({ id: clave, worker: id, tipo, texto: actividad, at: texto(cuando) || desde, seccion });
    const w = workers.get(id)!;
    const primera = w.estado !== 'ayuda';
    pon(id, { estado: 'ayuda', actividad: primera ? actividad : w.actividad, desde: primera ? (texto(cuando) || desde) : w.desde, acciones: [...w.acciones, actividad].slice(-6) });
  };
  if (lista(c.semanas).some((s) => s.estado === 'borrador')) pedir('coordinador', 'Aprueba el plan de la semana en el dashboard', null, 'semana', 'aprobar');
  for (const x of piezas) {
    const e = Object.hasOwn(ESPERAN, String(x.estado)) ? ESPERAN[String(x.estado)] : undefined;
    if (e) pedir(e.id, `${e.pide} ${titulo(x)}`, lista(x.historial).at(-1)?.fecha, `${texto(x.id)}:${x.estado}`, x.estado === 'error' ? 'fallo' : 'aprobar');
    for (const [red, r] of Object.entries(obj(x.publicacion))) {
      const estado = obj(r).estado;
      const clave = `${texto(x.id)}:${red}:${estado}`;
      if (estado === 'dudoso') pedir('comunidad', `Mira si ${titulo(x)} salió en ${REDES[red] ?? red}`, obj(r).fecha, clave, 'fallo', 'publicados');
      else if (estado === 'fallo') pedir('comunidad', `No se pudo publicar ${titulo(x)} en ${REDES[red] ?? red}`, obj(r).fecha, clave, 'fallo', 'publicados');
    }
  }
  const esperan = [...workers.values()].filter((w) => w.estado === 'ayuda').length;
  return { tarea: null, fase: paso?.fase ?? (esperan ? 'Esperando a Dani' : 'En reposo'), progreso: paso?.pct ?? 0, demo: false, workers: [...workers.values()], pendientes };
}

/** Mira los archivos cada 10 s (solo fecha y tamaño si no han cambiado) y avisa a la Oficina cuando hay algo nuevo. */
export class FuenteEstudio implements FuenteActividad {
  private canal: unknown = null;
  private progreso: unknown = null;
  private estadisticas: unknown = null;
  private huellas: Record<string, string> = {};
  private oyentes = new Set<() => void>();
  private reloj: ReturnType<typeof setInterval> | null = null;

  constructor(
    private dir: string,
    private ahora: () => Date = () => new Date(),
  ) {
    this.mirar();
  }

  empezar(): this {
    this.reloj ??= setInterval(() => this.mirar(), CADA_MS);
    this.reloj.unref();
    return this;
  }

  parar(): void {
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
  }

  alCambiar(fn: () => void): void {
    this.oyentes.add(fn);
  }

  actividad(): FloorActivity {
    return actividadEstudio(this.canal, this.progreso, this.ahora());
  }

  /** Cifras del canal para la barra derecha de businessOS. */
  canalDe(hoy: string, tz: string): DatosCanal {
    return { resumen: resumenCanal(this.canal, this.estadisticas, hoy, tz), redes: redesCanal(this.canal, this.estadisticas, tz) };
  }

  mirar(): void {
    const canal = this.leer('canal.json');
    const progreso = this.leer('progreso.json');
    const estadisticas = this.leer('estadisticas.json'); // no mueve a nadie en el piso: no avisa a la Oficina
    if (estadisticas !== undefined) this.estadisticas = estadisticas;
    if (canal !== undefined) this.canal = canal;
    if (progreso !== undefined) this.progreso = progreso;
    if (canal !== undefined || progreso !== undefined) for (const fn of this.oyentes) fn();
  }

  /** Contenido nuevo, null si el archivo ya no está, undefined si no hay novedad o está a medio escribir. */
  private leer(nombre: string): unknown {
    const ruta = join(this.dir, 'datos', nombre);
    let huella = 'no está';
    try {
      const s = statSync(ruta);
      huella = `${s.size}-${s.mtimeMs}`;
    } catch {
      /* aún no existe */
    }
    if (huella === (this.huellas[nombre] ?? 'no está')) return undefined;
    try {
      const datos: unknown = huella === 'no está' ? null : JSON.parse(readFileSync(ruta, 'utf8'));
      this.huellas[nombre] = huella;
      return datos;
    } catch {
      return undefined; // se vuelve a intentar en la siguiente pasada
    }
  }
}
