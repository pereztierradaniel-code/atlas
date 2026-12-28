// Actividad del equipo en modo coordinador: traduce las tareas y los agentes de la base de datos (eventos del
// bus) y las herramientas del SDK en movimientos de las personitas. No gasta tokens y NO toca la máquina de
// skills (`activity.ts`): se superpone a su resultado con `aplicar(base)`.
//
// - Planificar → el coordinador va a la sala de reuniones; entregar → al archivador.
// - Cada agente nuevo toma una personita fija libre (buscador, clientes, viabilidad, crítico, por ese orden):
//   su `puesto` es su rol y va a su mesa. Sin fijas libres sale una `dinamico` con `lookFor(seed)` y mesa extra.
// - Estados: trabajando (el gesto sale de la herramienta), esperando, terminado (20 s y vuelve a fumadores
//   o sale) y error (indicador rojo hasta que la tarea se cierra y pasan otros 20 s).
// - Las skills que crean subagentes hacen aparecer personitas temporales; el resto de skills llevan insignia.

import type { FloorActivity, OfficeAgent, OfficeTask, OfficeWorker, WorkerStatus } from '@shared/oficina';
import { lookFor } from './activity';
import { describeAction, type OfficeEvent, type ToolUseLite } from './events';

export const LIBERACION_MS = 20_000;
const COORD = 'coordinador';
const MAX_ACCIONES = 6;
/** Skills que ya gestiona la máquina de siempre (`activity.ts`). */
const SKILLS_DE_LA_MAQUINA = /^(ideas-negocio|roast-room|founder)|:(ideas-negocio|roast-room)$/;

type Fase = 'planificando' | 'esperando' | 'entregando' | 'terminada' | 'error';

interface TareaEq {
  id: string;
  titulo: string;
  fase: Fase;
  cerradaEn: number | null;
  /** Desde cuándo está en esta fase (ISO). */
  desde: string;
}

interface AgenteEq {
  agenteId: string;
  tareaId: string;
  rol: string;
  modelo: string;
  slot: string;
  fijo: boolean;
  estado: WorkerStatus;
  actividad: string;
  acciones: string[];
  /** Herramientas usadas en total (para estimar su avance sin preguntar al modelo). */
  pasos: number;
  desde: string;
  tokens: number;
  resultado?: string;
  /** Instante (ms) en que la personita se libera; null = aún no. */
  liberaEn: number | null;
  error: boolean;
}

export interface OpcionesActividadEquipo {
  /** Ids de las personitas fijas libres, por orden de asignación (sin el coordinador). */
  fijos: string[];
  nombreCoordinador?: string;
  now?: () => Date;
  /** Se llama cuando el estado cambia solo con el paso del tiempo (para volver a emitir). */
  onCambio?: () => void;
  liberacionMs?: number;
}

const hash = (s: string): number => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 1_000_003;
  return h + 100; // lejos de los asientos 1-7 de roast-room
};

const ESTADO_AGENTE: Record<OfficeAgent['estado'], WorkerStatus> = {
  pendiente: 'esperando',
  esperando: 'esperando',
  ejecutando: 'trabajando',
  terminado: 'terminado',
  fallido: 'error',
  cancelado: 'terminado',
};

const ACTIVIDAD_AGENTE: Record<OfficeAgent['estado'], string> = {
  pendiente: 'Espera su turno',
  esperando: 'Espera el trabajo de otros agentes',
  ejecutando: 'Se pone a trabajar',
  terminado: 'Ha entregado su parte',
  fallido: 'Ha fallado',
  cancelado: 'Cancelado',
};

/**
 * Avance estimado de un agente, sin llamadas al modelo: terminado = 100; esperando = 0; trabajando (o con
 * error) sube un 8 % por herramienta usada desde un 10 % y no pasa del 90 % hasta que entrega.
 */
function progresoAgente(a: Pick<AgenteEq, 'estado' | 'pasos'>): number {
  if (a.estado === 'terminado') return 100;
  if (a.estado === 'esperando' || a.estado === 'descansando') return 0;
  return Math.min(90, 10 + a.pasos * 8);
}

export class ActividadEquipo {
  private tareas = new Map<string, TareaEq>();
  private agentes = new Map<string, AgenteEq>();
  /** Skill (que no es de la máquina) que lleva el coordinador ahora. */
  private skill: string | null = null;
  private skillAgents = new Map<string, string>(); // id del encargo → id de la personita
  private temporales = new Map<string, OfficeWorker>();
  private readonly now: () => Date;
  private readonly liberacion: number;
  private readonly fijos: string[];

  constructor(private opts: OpcionesActividadEquipo) {
    this.now = opts.now ?? (() => new Date());
    this.liberacion = opts.liberacionMs ?? LIBERACION_MS;
    this.fijos = opts.fijos;
  }

  reset(): void {
    this.tareas.clear();
    this.agentes.clear();
    this.skill = null;
    this.skillAgents.clear();
    this.temporales.clear();
  }

  // ---------------------------------------------------------------- eventos del bus

  tarea(t: OfficeTask): void {
    const ahora = this.ms();
    let e = this.tareas.get(t.id);
    if (!e) {
      e = { id: t.id, titulo: t.instruccion.slice(0, 80), fase: 'planificando', cerradaEn: null, desde: this.now().toISOString() };
      this.tareas.set(t.id, e);
    }
    const cerrada = t.estado === 'terminada' || t.estado === 'fallida' || t.estado === 'cancelada' || t.estado === 'interrumpida';
    if (cerrada) {
      if (e.cerradaEn === null) e.cerradaEn = ahora;
      this.irA(e, t.estado === 'terminada' ? 'terminada' : 'error');
      for (const a of this.agentes.values()) {
        if (a.tareaId !== t.id) continue;
        if (a.error && a.liberaEn === null) this.liberar(a, ahora + this.liberacion);
        // Lo que seguía en marcha se ha cortado.
        else if (a.estado === 'trabajando' || a.estado === 'esperando') this.cerrarAgente(a, t.estado === 'terminada' ? 'terminado' : 'error', t.estado === 'terminada' ? 'Ha terminado la tarea' : 'La tarea se ha cortado', ahora);
      }
      this.agendar(this.liberacion + 50);
    } else {
      e.cerradaEn = null;
      if (e.fase === 'terminada' || e.fase === 'error') this.irA(e, 'planificando');
      if (e.fase === 'planificando' && [...this.agentes.values()].some((a) => a.tareaId === t.id)) this.irA(e, 'esperando');
    }
  }

  agente(a: OfficeAgent, tareaTitulo?: string): void {
    const ahora = this.ms();
    let e = this.agentes.get(a.id);
    if (!e) {
      const slot = this.asignar(a.id);
      e = {
        agenteId: a.id,
        tareaId: a.tareaId,
        rol: a.puesto ?? a.rol,
        modelo: a.modelo,
        slot: slot.id,
        fijo: slot.fijo,
        estado: 'esperando',
        actividad: '',
        acciones: [],
        pasos: 0,
        desde: this.now().toISOString(),
        tokens: 0,
        liberaEn: null,
        error: false,
      };
      this.agentes.set(a.id, e);
      const t = this.tareas.get(a.tareaId);
      if (t && t.fase === 'planificando') this.irA(t, 'esperando');
      if (!t && tareaTitulo) this.tareas.set(a.tareaId, { id: a.tareaId, titulo: tareaTitulo, fase: 'esperando', cerradaEn: null, desde: e.desde });
    }
    e.tokens = a.tokensIn + a.tokensOut;
    e.modelo = a.modelo;
    if (a.resultado) e.resultado = a.resultado.slice(0, 600);
    const nuevo = ESTADO_AGENTE[a.estado];
    if (a.estado === 'cancelado') {
      this.cerrarAgente(e, 'terminado', ACTIVIDAD_AGENTE.cancelado, ahora, 0);
      return;
    }
    if (nuevo !== e.estado || !e.actividad) {
      e.estado = nuevo;
      e.actividad = ACTIVIDAD_AGENTE[a.estado];
      e.desde = this.now().toISOString();
      e.error = a.estado === 'fallido';
      if (a.estado === 'fallido') {
        const t = this.tareas.get(a.tareaId);
        e.actividad = `Ha fallado${a.error ? `: ${a.error.slice(0, 80)}` : ''}`;
        // El error se queda hasta que la tarea se cierra y pasan 20 s.
        e.liberaEn = t?.cerradaEn != null ? ahora + this.liberacion : null;
      } else if (a.estado === 'terminado') {
        e.liberaEn = ahora + this.liberacion;
        this.agendar(this.liberacion + 50);
      } else e.liberaEn = null;
    }
  }

  /** Herramienta que usa un agente ahora: define el gesto (lee / teclea) y su actividad. */
  herramienta(agenteId: string, uso: ToolUseLite): void {
    const e = this.agentes.get(agenteId);
    if (!e || e.estado === 'terminado' || e.error) return;
    const texto = describeAction(uso);
    e.estado = 'trabajando';
    e.actividad = texto;
    e.acciones.push(texto);
    e.pasos++;
    if (e.acciones.length > MAX_ACCIONES) e.acciones.splice(0, e.acciones.length - MAX_ACCIONES);
  }

  // ---------------------------------------------------------------- mensajes del SDK (coordinador y skills)

  evento(ev: OfficeEvent): void {
    if (ev.k === 'end') {
      this.skill = null;
      this.skillAgents.clear();
      this.temporales.clear();
      return;
    }
    if (ev.k === 'results') {
      for (const id of ev.ids) {
        const w = this.skillAgents.get(id);
        const t = w && this.temporales.get(w);
        if (t) {
          t.estado = 'terminado';
          t.actividad = 'Ha entregado su parte';
        }
      }
      return;
    }
    if (ev.parent) return; // lo de dentro de un subagente es suyo
    for (const u of ev.uses) {
      if (u.name === 'Skill' && u.input.skill) this.alSkill(u.input.skill);
      else if ((u.name === 'Agent' || u.name === 'Task') && this.skill) this.alEncargoDeSkill(u);
      else if (/(^|__)lanzar_equipo$|(^|__)pedir_revision$/.test(u.name)) this.coordinadorFase('esperando', true);
      else if (/(^|__)entregar_resultado$/.test(u.name)) this.coordinadorFase('entregando', false);
    }
  }

  private coordinadorFase(fase: Fase, soloSiPlanifica: boolean): void {
    for (const t of this.tareas.values()) {
      if (t.cerradaEn !== null) continue;
      if (soloSiPlanifica && t.fase !== 'planificando' && t.fase !== 'esperando') continue;
      this.irA(t, fase);
    }
  }

  private alSkill(nombre: string): void {
    const s = nombre.replace(/^\//, '').toLowerCase();
    if (SKILLS_DE_LA_MAQUINA.test(s) || s.startsWith('founder')) return; // las gestiona activity.ts
    this.skill = s;
  }

  private alEncargoDeSkill(u: ToolUseLite): void {
    const n = this.skillAgents.size + 1;
    const id = `skill-${n}`;
    const desc = u.input.description ?? 'Un encargo';
    const nombre = desc.split(/[:·—-]/)[0]!.trim().slice(0, 28) || `Ayudante ${n}`;
    this.skillAgents.set(u.id, id);
    this.temporales.set(id, {
      id,
      nombre,
      puesto: nombre,
      sala: 'reuniones',
      estado: 'trabajando',
      actividad: desc,
      paso: this.skill,
      desde: this.now().toISOString(),
      acciones: [],
      alerta: false,
      temporal: true,
      aspecto: lookFor(hash(id)),
      tipo: 'skill',
      skill: this.skill ?? undefined,
    });
  }

  // ---------------------------------------------------------------- resultado para la interfaz

  /** Mezcla el estado de la máquina de skills con lo del modo coordinador. No modifica `base`. */
  aplicar(base: FloorActivity): FloorActivity {
    this.purgar();
    const hayTareas = this.tareas.size > 0 || this.agentes.size > 0;
    if (!hayTareas && !this.skill && this.temporales.size === 0) return base;
    // Con una skill de la máquina en marcha, manda la máquina (el modo coordinador no se activa con skills).
    if (base.tarea && base.tarea !== 'investigacion') return base;

    const workers = new Map(base.workers.map((w) => [w.id, { ...w, acciones: [...w.acciones] }]));
    const coord = workers.get(COORD);
    const abiertas = [...this.tareas.values()].filter((t) => t.cerradaEn === null || this.ms() - t.cerradaEn < this.liberacion);
    const t = abiertas.at(-1);

    if (coord && t) {
      const sala = t.fase === 'planificando' ? 'reuniones' : t.fase === 'entregando' || t.fase === 'terminada' ? 'archivador' : 'principal';
      const estado: WorkerStatus = t.fase === 'terminada' ? 'terminado' : t.fase === 'error' ? 'error' : t.fase === 'esperando' ? 'esperando' : 'trabajando';
      const actividad = { planificando: 'Planifica el equipo', esperando: 'Espera los informes de su equipo', entregando: 'Entrega el resultado en el archivador', terminada: 'Ha dejado el resultado en el archivador', error: 'La tarea no ha podido terminar' }[t.fase];
      if (coord.estado !== 'ayuda' || t.fase === 'error') Object.assign(coord, { sala, estado, actividad, paso: null });
      Object.assign(coord, { tareaId: t.id, tareaTitulo: t.titulo, desde: t.desde });
    }
    if (coord && this.skill) {
      coord.skill = this.skill;
      if (!t) Object.assign(coord, { tipo: 'fijo' });
    }

    for (const a of this.agentes.values()) {
      const base0 = workers.get(a.slot);
      const comun = {
        sala: 'principal' as const,
        estado: a.estado,
        actividad: a.actividad,
        paso: null,
        desde: a.desde,
        acciones: [...a.acciones],
        puesto: a.rol,
        agenteId: a.agenteId,
        modelo: a.modelo,
        tareaId: a.tareaId,
        tareaTitulo: this.tareas.get(a.tareaId)?.titulo,
        rol: a.rol,
        coordinador: this.opts.nombreCoordinador ?? 'Coordinador',
        tokens: a.tokens,
        resultado: a.resultado,
        progreso: progresoAgente(a),
      };
      if (a.fijo && base0) Object.assign(base0, comun, { tipo: 'fijo' as const, alerta: false });
      else if (!a.fijo) {
        workers.set(a.slot, { id: a.slot, nombre: a.rol.slice(0, 22), alerta: false, temporal: true, aspecto: lookFor(hash(a.agenteId)), tipo: 'dinamico', ...comun });
      }
    }
    for (const w of this.temporales.values()) workers.set(w.id, { ...w, acciones: [...w.acciones] });

    const lista = [...workers.values()];
    const propios = [...this.agentes.values()].filter((a) => abiertas.some((x) => x.id === a.tareaId));
    const hechos = propios.filter((a) => a.estado === 'terminado').length;
    let { tarea, fase, progreso } = base;
    if (!base.tarea && t) {
      tarea = 'investigacion';
      progreso = t.fase === 'terminada' ? 100 : t.fase === 'planificando' ? 5 : t.fase === 'entregando' ? 95 : propios.length ? 10 + Math.round((80 * hechos) / propios.length) : 10;
      fase = { planificando: 'Planificando el equipo', esperando: `${hechos} de ${propios.length} agentes han terminado`, entregando: 'Entregando el resultado', terminada: 'Terminado', error: 'Con errores' }[t.fase];
    }
    // El coordinador lleva el avance de la tarea (agentes terminados entre el total y la fase del plan).
    if (coord && t) coord.progreso = progreso;
    return { ...base, tarea, fase, progreso, workers: lista };
  }

  // ---------------------------------------------------------------- utilidades

  private ms(): number {
    return this.now().getTime();
  }

  private irA(t: TareaEq, fase: Fase): void {
    if (t.fase === fase) return;
    t.fase = fase;
    t.desde = this.now().toISOString();
  }

  private asignar(agenteId: string): { id: string; fijo: boolean } {
    const usados = new Set([...this.agentes.values()].map((a) => a.slot));
    const libre = this.fijos.find((f) => !usados.has(f));
    return libre ? { id: libre, fijo: true } : { id: `dyn-${agenteId}`, fijo: false };
  }

  private liberar(a: AgenteEq, en: number): void {
    a.liberaEn = en;
    this.agendar(Math.max(0, en - this.ms()) + 50);
  }

  private cerrarAgente(a: AgenteEq, estado: WorkerStatus, actividad: string, ahora: number, holgura = this.liberacion): void {
    a.estado = estado;
    a.actividad = actividad;
    a.desde = this.now().toISOString();
    a.error = estado === 'error';
    a.liberaEn = ahora + holgura;
  }

  /** Quita lo que ya cumplió sus 20 s (las fijas vuelven a fumadores; las dinámicas salen del piso). */
  private purgar(): void {
    const ahora = this.ms();
    for (const [id, a] of this.agentes) if (a.liberaEn !== null && a.liberaEn <= ahora) this.agentes.delete(id);
    for (const [id, t] of this.tareas) {
      if (t.cerradaEn !== null && ahora - t.cerradaEn >= this.liberacion && ![...this.agentes.values()].some((a) => a.tareaId === id)) this.tareas.delete(id);
    }
  }

  private agendar(ms: number): void {
    if (!this.opts.onCambio) return;
    const t = setTimeout(() => this.opts.onCambio?.(), ms);
    (t as { unref?: () => void }).unref?.();
  }
}
