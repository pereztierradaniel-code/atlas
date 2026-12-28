// Conexión oficina → Atlas (fase 6, parte 6): quién trabaja en la oficina (panel Subagentes) y
// avisos de «necesita ayuda» y «terminado» (voz y panel en Atlas, y Telegram).
// La detección es pura (se prueba sin servidor); OfficeNotifier solo la engancha a la oficina.

import { randomUUID } from 'node:crypto';
import type { AtlasAgent, AtlasNotice } from '@shared/atlas';
import type { OfficeFloorState, OfficeState, OfficeTask } from '@shared/oficina';
import type { AppContext } from '../context';
import type { EnviarTelegram } from '../telegram/silencio';
import { aviso as conVoz, tresConclusiones } from '../telegram/voz';

const AVISOS_KEY = 'atlasAvisos';
/** Cuántos avisos se guardan y cuánto tiempo se enseñan en Atlas. */
const MAX_AVISOS = 10;
export const AVISO_TTL_MS = 2 * 60 * 60_000;

/** Un aviso detectado antes de guardarse. `demo` = viene de la grabación (no va a Telegram). */
export interface AvisoNuevo {
  tipo: AtlasNotice['tipo'];
  piso?: number;
  /** Terminal que lo provoca (avisos de la app de terminales). */
  terminal?: string;
  texto: string;
  demo: boolean;
  /** Tarea de la oficina (modo coordinador) y su resultado. */
  tareaId?: string;
  nota?: string;
  web?: string;
}

interface StoredNotice extends AtlasNotice {
  visto: boolean;
}

/** Lo que se le ha torcido al estudio de vídeo. Lo que solo espera aprobación no cuenta: sale en businessOS (Dani, 2026-12-23). */
const fallosDelEstudio = (f: OfficeFloorState) => (f.actividad?.pendientes ?? []).filter((p) => p.tipo === 'fallo');

/** Por qué un piso necesita a Dani (null si no lo necesita). */
export function motivoAyuda(f: OfficeFloorState): string | null {
  if (f.enObras) return null;
  const pendientes = f.chat?.pending.length ?? 0;
  if (pendientes > 0) return pendientes === 1 ? 'hay un permiso esperando en el chat del piso' : `hay ${pendientes} permisos esperando en el chat del piso`;
  if (f.actividad?.pendientes) return fallosDelEstudio(f)[0]?.texto ?? null;
  const w = f.actividad?.workers.find((x) => x.estado === 'ayuda' || x.alerta);
  return w ? `${w.nombre} ${w.alerta ? 'espera tu permiso' : 'necesita que le contestes'}` : null;
}

// Las tareas delegadas (`investigacion`) avisan desde el bus (avisarTareas), con su nota: aquí no, para no duplicar.
const terminado = (f: OfficeFloorState) => !!f.actividad?.tarea && f.actividad.tarea !== 'investigacion' && f.actividad.progreso >= 100;

/**
 * Compara dos fotos de la oficina y devuelve los avisos nuevos: un piso empieza a necesitar ayuda
 * o una tarea llega al 100 %. Con `prev` null (arranque) no avisa de nada: solo toma la referencia.
 */
export function detectarAvisos(prev: OfficeState | null, next: OfficeState): AvisoNuevo[] {
  if (!prev) return [];
  const out: AvisoNuevo[] = [];
  for (const f of next.floors) {
    const antes = prev.floors.find((p) => p.id === f.id);
    if (!antes || f.enObras) continue;
    const demo = !!f.actividad?.demo;
    if (f.actividad?.pendientes) {
      // Permisos del chat y fallos van por separado: ninguno tapa al otro, y cada fallo nuevo avisa aunque ya hubiera otro.
      if (f.chat?.pending.length && !antes.chat?.pending.length) out.push({ tipo: 'ayuda', piso: f.numero, texto: `${f.nombre} necesita tu ayuda: ${motivoAyuda(f)}.`, demo });
      const ya = new Set(fallosDelEstudio(antes).map((x) => x.id));
      const nuevas = fallosDelEstudio(f).filter((x) => !ya.has(x.id)).map((x) => x.texto);
      if (nuevas.length) out.push({ tipo: 'ayuda', piso: f.numero, texto: `${f.nombre}: ${nuevas.join('; ').slice(0, 170)}. En la sección Vídeos del dashboard.`, demo });
      continue;
    }
    const ayuda = motivoAyuda(f);
    if (ayuda && !motivoAyuda(antes)) out.push({ tipo: 'ayuda', piso: f.numero, texto: `${f.nombre} necesita tu ayuda: ${ayuda}.`, demo });
    if (terminado(f) && !(terminado(antes) && antes.actividad?.tarea === f.actividad?.tarea)) {
      out.push({ tipo: 'terminado', piso: f.numero, texto: `${f.nombre} ha terminado ${f.actividad!.tarea}. El informe está en el archivador.`, demo });
    }
  }
  return out;
}

/** Trabajadores de la oficina ocupados, para el panel Subagentes de Atlas. Los que descansan no salen. */
export function agentesDeOficina(state: OfficeState): AtlasAgent[] {
  const out: AtlasAgent[] = [];
  for (const f of state.floors) {
    for (const w of f.actividad?.workers ?? []) {
      if (w.estado === 'descansando' || w.estado === 'terminado') continue;
      const fallo = fallosDelEstudio(f).find((p) => p.worker === w.id);
      if (f.actividad?.pendientes && w.estado === 'ayuda' && !w.alerta && !fallo) continue; // solo espera aprobación: eso, en businessOS
      out.push({ id: `oficina:${f.id}:${w.id}`, name: w.nombre, task: `${f.nombre} · ${fallo?.texto ?? w.actividad}`, piso: f.numero, alerta: w.alerta || w.estado === 'ayuda' });
    }
  }
  // Los que necesitan a Dani primero; como mucho 6 para no llenar el panel.
  return out.sort((a, b) => Number(!!b.alerta) - Number(!!a.alerta)).slice(0, 6);
}

function readNotices(ctx: AppContext): StoredNotice[] {
  const raw = ctx.kv.get<StoredNotice[]>(AVISOS_KEY);
  return Array.isArray(raw) ? raw.filter((n) => n && typeof n.id === 'string' && typeof n.at === 'string') : [];
}

export function guardarAviso(ctx: AppContext, aviso: AvisoNuevo, now: Date = ctx.now()): AtlasNotice {
  const n: StoredNotice = {
    id: randomUUID(),
    tipo: aviso.tipo,
    ...(aviso.piso !== undefined ? { piso: aviso.piso } : {}),
    ...(aviso.terminal ? { terminal: aviso.terminal } : {}),
    ...(aviso.tareaId ? { tareaId: aviso.tareaId } : {}),
    ...(aviso.nota ? { nota: aviso.nota } : {}),
    ...(aviso.web ? { web: aviso.web } : {}),
    texto: aviso.texto.slice(0, 240),
    at: now.toISOString(),
    visto: false,
  };
  ctx.kv.set(AVISOS_KEY, [...readNotices(ctx), n].slice(-MAX_AVISOS));
  const { visto: _v, ...pub } = n;
  return pub;
}

/** Avisos sin ver de las últimas horas (el más nuevo al final). */
export function avisosPendientes(ctx: AppContext, now: Date = ctx.now()): AtlasNotice[] {
  return readNotices(ctx)
    .filter((n) => !n.visto && now.getTime() - Date.parse(n.at) < AVISO_TTL_MS)
    .map(({ visto: _v, ...n }) => n);
}

/** Marca un aviso como visto (o todos con id null). Devuelve false si no existía. */
export function marcarVisto(ctx: AppContext, id: string | null): boolean {
  const all = readNotices(ctx);
  const found = id === null || all.some((n) => n.id === id);
  ctx.kv.set(AVISOS_KEY, all.map((n) => (id === null || n.id === id ? { ...n, visto: true } : n)));
  return found;
}

export interface OfficeSource {
  state(): OfficeState;
  subscribe(fn: () => void): () => void;
}

/**
 * Vigila la oficina: guarda cada aviso para Atlas y, por Telegram, manda las peticiones de ayuda
 * (decidido 2026-11-26; salvo las de la demostración). El final de cada tarea lo manda avisarTareas.
 * `telegram` null = sin Telegram.
 */
export class OfficeNotifier {
  private prev: OfficeState | null;
  private off: () => void;

  constructor(
    private ctx: AppContext,
    office: OfficeSource,
    private telegram: EnviarTelegram | null = null,
    /** true si los permisos ya llegan a Telegram con botones: entonces no se manda además el texto. */
    private conBotones: () => boolean = () => false,
  ) {
    this.prev = office.state();
    this.off = office.subscribe(() => this.check(office.state()));
  }

  private check(next: OfficeState): void {
    const nuevos = detectarAvisos(this.prev, next);
    this.prev = next;
    for (const a of nuevos) {
      guardarAviso(this.ctx, a);
      if (this.telegram && !a.demo && a.tipo === 'ayuda' && !(a.texto.includes('permiso') && this.conBotones())) {
        // Un permiso sale también de noche.
        this.telegram(conVoz('🙋', 'ayuda', a.texto), { urgente: a.texto.includes('permiso') }).catch((err) => console.error('[oficina] no se pudo avisar por Telegram:', (err as Error).message));
      }
    }
  }

  dispose(): void {
    this.off();
  }
}

/** Lo mínimo del bus de tareas que necesitan los avisos (TaskBus lo cumple). */
export interface FuenteTareas {
  on(evento: 'tarea:estado', fn: (e: { tarea: OfficeTask; antes: OfficeTask['estado'] }) => void): () => void;
}

/** Aviso para Atlas de una tarea delegada que termina o falla (null si ese estado no avisa). */
export function avisoDeTarea(t: OfficeTask, nombrePlanta: (id: string) => string = (id) => id): AvisoNuevo | null {
  const planta = nombrePlanta(t.planta);
  const resumen = t.instruccion.replace(/\s+/g, ' ').trim().slice(0, 80);
  const base = { tareaId: t.id, demo: false, ...(t.nota ? { nota: t.nota } : {}), ...(t.web ? { web: t.web } : {}) };
  if (t.estado === 'terminada') return { ...base, tipo: 'terminado', texto: `${planta} ha terminado «${resumen}».${t.nota ? ' La nota está en el segundo cerebro.' : ''}` };
  if (t.estado === 'fallida') return { ...base, tipo: 'error', texto: `${planta} no pudo terminar «${resumen}»: ${(t.error ?? 'error desconocido').slice(0, 120)}` };
  if (t.estado === 'esperando') return { ...base, tipo: 'ayuda', texto: `${planta} espera tu respuesta para seguir con «${resumen}». Contéstale en el chat del piso.` };
  if (t.estado === 'interrumpida') return { ...base, tipo: 'ayuda', texto: `${planta}: «${resumen}» quedó interrumpida. Pulsa «Reanudar» en la oficina.` };
  return null;
}

/** Cuántas tareas recuerda avisarTareas para no repetir el aviso por Telegram. */
const MAX_AVISADAS = 500;

/**
 * Guarda los avisos de las tareas delegadas para Atlas y los manda por Telegram una sola vez por tarea
 * y estado: terminada (con 3 conclusiones), fallida (con el error), interrumpida o esperando una respuesta.
 * Devuelve la función para dejar de escuchar.
 */
export function avisarTareas(
  ctx: AppContext,
  bus: FuenteTareas,
  telegram: ((text: string) => Promise<void>) | null = null,
  nombrePlanta?: (id: string) => string,
): () => void {
  const avisadas = new Set<string>();
  return bus.on('tarea:estado', ({ tarea, antes }) => {
    if (antes === tarea.estado) return;
    const a = avisoDeTarea(tarea, nombrePlanta);
    if (!a) return;
    guardarAviso(ctx, a);
    const clave = `${tarea.id}:${tarea.estado}`;
    // Cada pregunta es nueva: «esperando» avisa siempre; los finales, una sola vez.
    if (!telegram || (tarea.estado !== 'esperando' && avisadas.has(clave))) return;
    avisadas.add(clave);
    if (avisadas.size > MAX_AVISADAS) avisadas.delete(avisadas.values().next().value!);
    const [emoji, tipo] = a.tipo === 'terminado' ? (['✅', 'hecho'] as const) : a.tipo === 'error' ? (['❌', 'fallo'] as const) : (['⏸️', 'ayuda'] as const);
    const puntos = a.tipo === 'terminado' ? tresConclusiones(tarea.resumen).map((c) => `\n· ${c}`).join('') : '';
    telegram(conVoz(emoji, tipo, a.texto) + puntos).catch((err) => console.error('[oficina] no se pudo avisar por Telegram:', (err as Error).message));
  });
}
