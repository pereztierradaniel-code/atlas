// Máquina de estados de un piso: con los eventos de oficina decide, para cada personita, en qué sala
// está, qué hace y cuánto avanza la tarea. No gasta tokens: solo mira los eventos del SDK.
//
// ideas-negocio: todos a su mesa; el que tiene el turno teclea y los demás esperan
// (buscador → clientes → viabilidad → crítico, 20/40/60/80 %); con el encargo del coordinador todos
// van a la sala de reuniones; al guardar el informe el coordinador va al archivador y, al acabar, 100 %.
// roast-room: aparecen 7 personas en la sala de reuniones; al acabar desaparecen y el coordinador
// guarda el resultado en el archivador.
// founder-* / founder:: el coordinador va al ordenador potente y los demás vuelven a fumadores.

import type { FloorActivity, FloorTask, OfficeWorker, WorkerLook, WorkerStatus } from '@shared/oficina';
import { describeAction, type OfficeEvent, type ToolUseLite } from './events';
import type { WorkerConfig } from './floors';

const MAX_ACCIONES = 6;
export const ROAST_SEATS = 7;
const COORD = 'coordinador';

const SKIN = ['#f3d6bd', '#e0b48f', '#c68a5e', '#8d5a3b', '#f1c9a5', '#a8714a'];
const HAIR_COLOR = ['#141414', '#2b2118', '#8a4b22', '#c9a15a', '#9aa3ab', '#b3412c'];
const CLOTH = ['#1f3a5f', '#2f8f83', '#7a4fa3', '#b5543c', '#4c6b2f', '#c99a2e', '#3f4a5a'];
const HAIR: WorkerLook['pelo'][] = ['corto', 'largo', 'rizado', 'calvo', 'coleta', 'mono'];
const ROPA: WorkerLook['ropa'][] = ['camisa', 'jersey', 'chaqueta', 'sudadera'];
const ACC: WorkerLook['accesorio'][] = ['gafas', 'auriculares', 'gorra', 'pajarita', 'ninguno', 'ninguno'];

/** Aspecto generado a partir de un número (siempre el mismo para el mismo asiento). */
export function lookFor(seed: number): WorkerLook {
  const pick = <T>(arr: T[], salt: number): T => arr[Math.abs((seed * 2654435761 + salt * 40503) >>> 0) % arr.length]!;
  return { piel: pick(SKIN, 1), pelo: pick(HAIR, 2), colorPelo: pick(HAIR_COLOR, 3), ropa: pick(ROPA, 4), colorRopa: pick(CLOTH, 5), accesorio: pick(ACC, 6) };
}

const PASOS: Record<string, string> = {
  buscador: 'Buscador de oportunidades',
  clientes: 'Analista de clientes',
  viabilidad: 'Analista de viabilidad',
  critico: 'Revisor crítico',
};

interface Internal extends Omit<OfficeWorker, 'estado' | 'alerta'> {
  estado: WorkerStatus;
}

export class FloorActivityMachine {
  private workers = new Map<string, Internal>();
  private tarea: FloorTask | null = null;
  private fase = 'En reposo';
  private progreso = 0;
  /** id de encargo (Agent/Task) → personita que lo hace. */
  private agents = new Map<string, string>();
  /** id de cualquier herramienta → personita que la usó (para el «!» de los permisos). */
  private owners = new Map<string, string>();
  /** Preguntas a Dani (AskUserQuestion) aún sin respuesta. */
  private asks = new Set<string>();
  private alertas = new Set<string>();
  private coordinadorCerro = false;
  private informeGuardado = false;
  private seatsUsed = 0;
  demo = false;

  constructor(
    private team: WorkerConfig[],
    private cadena: string[],
    private now: () => Date = () => new Date(),
  ) {
    this.reset();
  }

  /** Todos a fumadores: el piso está en reposo. */
  reset(): void {
    this.workers.clear();
    for (const w of this.team) {
      this.workers.set(w.id, {
        id: w.id,
        nombre: w.nombre,
        puesto: w.puesto,
        aspecto: w.aspecto,
        sala: 'fumadores',
        estado: 'descansando',
        actividad: 'Descansa',
        paso: null,
        desde: this.now().toISOString(),
        acciones: [],
        temporal: false,
      });
    }
    this.tarea = null;
    this.fase = 'En reposo';
    this.progreso = 0;
    this.agents.clear();
    this.owners.clear();
    this.asks.clear();
    this.alertas.clear();
    this.coordinadorCerro = false;
    this.informeGuardado = false;
    this.seatsUsed = 0;
  }

  snapshot(): FloorActivity {
    return {
      tarea: this.tarea,
      fase: this.fase,
      progreso: this.progreso,
      demo: this.demo,
      workers: [...this.workers.values()].map((w) => {
        const alerta = this.alertas.has(w.id);
        const ayuda = alerta || (w.id === COORD && this.asks.size > 0);
        return { ...w, acciones: [...w.acciones], alerta, estado: ayuda ? 'ayuda' : w.estado };
      }),
    };
  }

  /** Permisos pendientes del chat del piso: la personita que los pidió se queda quieta con «!». */
  setPending(toolUseIds: (string | undefined)[]): boolean {
    const next = new Set(toolUseIds.map((id) => (id && this.owners.get(id)) || COORD));
    const changed = next.size !== this.alertas.size || [...next].some((id) => !this.alertas.has(id));
    this.alertas = next;
    return changed;
  }

  apply(ev: OfficeEvent): void {
    if (ev.k === 'tools') for (const t of ev.uses) this.onTool(t, ev.parent);
    else if (ev.k === 'results') for (const id of ev.ids) this.onResult(id);
    else this.onEnd(ev.ok);
  }

  // ---------------------------------------------------------------- herramientas

  private onTool(t: ToolUseLite, parent: string | null): void {
    const ownerId = (parent && this.agents.get(parent)) || COORD;
    this.owners.set(t.id, ownerId);
    const owner = this.workers.get(ownerId);
    if (owner) this.log(owner, describeAction(t));

    // Lo que hagan los subagentes por dentro (agent-reach, encargos anidados…) es solo actividad suya.
    if (parent) return;

    const coord = this.workers.get(COORD);
    if (coord?.estado === 'ayuda' && this.asks.size === 0) this.set(coord, { estado: 'trabajando' });

    if (t.name === 'Skill' && t.input.skill) this.onSkill(t.input.skill);
    else if (t.name === 'Agent' || t.name === 'Task') this.onAgent(t);
    else if (t.name === 'AskUserQuestion') {
      this.asks.add(t.id);
      if (coord) this.set(coord, { actividad: 'Espera tu respuesta' });
    } else if (/^(Write|Edit|MultiEdit)$/.test(t.name) && /[\\/]informes[\\/]/i.test(t.input.file_path ?? '') && this.tarea) {
      this.informeGuardado = true;
      if (coord) this.set(coord, { sala: 'archivador', estado: 'trabajando', actividad: 'Guarda el informe en el archivador' });
      if (this.tarea === 'ideas-negocio') this.fase = 'Guardando el informe';
    }
  }

  private onSkill(name: string): void {
    const skill = name.replace(/^\//, '').toLowerCase();
    const coord = this.workers.get(COORD);
    if (skill === 'ideas-negocio' || skill.endsWith(':ideas-negocio')) {
      this.reset();
      this.tarea = 'ideas-negocio';
      this.fase = 'Preguntas previas';
      for (const w of this.regulars()) {
        if (w.id === COORD) this.set(w, { sala: 'principal', estado: 'trabajando', actividad: 'Prepara el encargo', paso: 'Preguntas previas' });
        else this.set(w, { sala: 'principal', estado: 'esperando', actividad: 'Espera su turno', paso: null });
      }
    } else if (skill === 'roast-room' || skill.endsWith(':roast-room')) {
      this.clearTemporales();
      this.tarea = 'roast-room';
      this.fase = 'Roast room';
      this.progreso = 0;
      this.coordinadorCerro = false;
      this.informeGuardado = false;
      for (let i = 1; i <= ROAST_SEATS; i++) {
        const id = `asiento-${i}`;
        this.workers.set(id, {
          id,
          nombre: `Asiento ${i}`,
          puesto: `Asiento ${i}`,
          aspecto: lookFor(i),
          sala: 'reuniones',
          estado: 'esperando',
          actividad: 'Se sienta en la sala de reuniones',
          paso: 'Roast room',
          desde: this.now().toISOString(),
          acciones: [],
          temporal: true,
        });
      }
      if (coord) this.set(coord, { sala: 'reuniones', estado: 'trabajando', actividad: 'Dirige el roast room', paso: 'Roast room' });
    } else if (skill.startsWith('founder')) {
      this.clearTemporales();
      this.tarea = 'founder';
      this.fase = `Simulación · ${skill}`;
      this.progreso = 0;
      for (const w of this.regulars()) {
        if (w.id === COORD) this.set(w, { sala: 'ordenador', estado: 'trabajando', actividad: `Simulación de negocio: ${skill}`, paso: skill });
        else this.set(w, { sala: 'fumadores', estado: 'descansando', actividad: 'Descansa', paso: null });
      }
    }
  }

  private onAgent(t: ToolUseLite): void {
    const rol = t.input.rol;
    const desc = t.input.description ?? 'Un encargo';
    if (this.tarea === 'roast-room') {
      const seat = this.workers.get(`asiento-${(this.seatsUsed % ROAST_SEATS) + 1}`);
      this.seatsUsed++;
      if (!seat) return;
      this.agents.set(t.id, seat.id);
      // El primer encargo de cada asiento le da nombre (la descripción suele ser el personaje).
      if (seat.nombre.startsWith('Asiento ')) {
        const nombre = desc.split(/[:·—-]/)[0]!.trim().slice(0, 28) || seat.nombre;
        seat.nombre = nombre;
        seat.puesto = nombre;
      }
      this.set(seat, { estado: 'trabajando', actividad: desc });
      return;
    }
    if (this.tarea === 'founder') return; // los subagentes de founder son trabajo del ordenador potente

    if (rol === COORD) {
      this.fase = 'Reunión final';
      for (const w of this.regulars()) {
        this.set(w, {
          sala: 'reuniones',
          estado: w.id === COORD ? 'trabajando' : 'esperando',
          actividad: w.id === COORD ? 'Compara los informes y cierra el resultado' : 'Comenta su informe en la reunión',
          paso: 'Reunión final',
        });
      }
      this.agents.set(t.id, COORD);
      return;
    }

    // Un encargo suelto fuera de una tarea (p. ej. un Explore) es trabajo del coordinador.
    if (!this.tarea && !(rol && this.cadena.includes(rol))) return;
    // Si falta la etiqueta, el encargo es del primero de la cadena que aún no ha terminado.
    const id = rol && this.cadena.includes(rol) ? rol : this.cadena.find((c) => this.workers.get(c)?.estado !== 'terminado');
    const w = id ? this.workers.get(id) : undefined;
    if (!w) return;
    if (!this.tarea) this.tarea = 'ideas-negocio';
    this.agents.set(t.id, w.id);
    const n = this.cadena.indexOf(w.id) + 1;
    this.fase = `Paso ${n}/${this.cadena.length + 1} · ${PASOS[w.id] ?? w.puesto}`;
    this.set(w, { sala: 'principal', estado: 'trabajando', actividad: desc, paso: PASOS[w.id] ?? w.puesto });
    for (const other of this.regulars()) {
      if (other.id === w.id || other.id === COORD) continue;
      if (other.estado !== 'terminado') this.set(other, { sala: 'principal', estado: 'esperando', actividad: 'Espera su turno' });
    }
    const coord = this.workers.get(COORD);
    if (coord) this.set(coord, { sala: 'principal', estado: 'esperando', actividad: `Espera el informe de ${w.puesto.toLowerCase()}` });
  }

  // ---------------------------------------------------------------- resultados y fin de turno

  private onResult(id: string): void {
    if (this.asks.delete(id)) {
      const coord = this.workers.get(COORD);
      if (coord) this.set(coord, { estado: 'trabajando', actividad: 'Sigue con tu respuesta' });
      return;
    }
    const wid = this.agents.get(id);
    if (!wid) return;
    this.agents.delete(id);
    const w = this.workers.get(wid);
    if (!w) return;
    if (w.temporal) {
      this.set(w, { estado: 'terminado', actividad: 'Ha dado su opinión' });
      this.progreso = Math.min(90, Math.round((this.seatsUsed / ROAST_SEATS) * 90));
      return;
    }
    if (w.id === COORD) {
      this.coordinadorCerro = true;
      this.progreso = Math.max(this.progreso, 90);
      this.fase = 'Rellenando la web y el informe';
      this.set(w, { sala: 'principal', estado: 'trabajando', actividad: 'Rellena la web y guarda el informe' });
      for (const o of this.regulars()) if (o.id !== COORD) this.set(o, { sala: 'principal', estado: 'terminado', actividad: 'Ha terminado su parte' });
      return;
    }
    const n = this.cadena.indexOf(w.id) + 1;
    if (n > 0) this.progreso = Math.max(this.progreso, n * 20);
    this.set(w, { estado: 'terminado', actividad: 'Ha entregado su informe' });
    const coord = this.workers.get(COORD);
    if (coord && this.tarea === 'ideas-negocio') this.set(coord, { estado: 'trabajando', actividad: `Guarda el informe de ${w.puesto.toLowerCase()}` });
  }

  private onEnd(ok: boolean): void {
    const coord = this.workers.get(COORD);
    if (!this.tarea || !coord) return;
    // Al acabar el turno, lo que siga en marcha se ha cortado.
    this.agents.clear();
    if (!ok) {
      this.set(coord, { estado: 'ayuda', actividad: 'Algo ha fallado: mira el chat' });
      return;
    }
    if (this.tarea === 'ideas-negocio' && (this.coordinadorCerro || this.informeGuardado) && this.progreso >= 80) {
      this.progreso = 100;
      this.fase = 'Terminado';
      this.set(coord, { sala: 'archivador', estado: 'terminado', actividad: 'Ha dejado el informe en el archivador' });
      for (const w of this.regulars()) if (w.id !== COORD) this.set(w, { estado: 'terminado' });
      return;
    }
    if (this.tarea === 'roast-room' && this.seatsUsed > 0) {
      this.clearTemporales();
      this.progreso = 100;
      this.fase = 'Roast room terminado';
      this.set(coord, { sala: 'archivador', estado: 'terminado', actividad: 'Ha guardado el resultado en el archivador' });
      return;
    }
    if (this.tarea === 'founder') {
      this.progreso = 100;
      this.fase = `${this.fase} · terminada`;
      this.set(coord, { estado: 'terminado', actividad: 'Ha terminado la simulación: mira el chat' });
      return;
    }
    if (this.progreso === 100) return;
    // El turno acaba sin terminar: el coordinador espera a Dani (preguntas, «¿sigo?»…).
    this.set(coord, { estado: 'ayuda', actividad: 'Espera tu respuesta en el chat' });
  }

  // ---------------------------------------------------------------- utilidades

  private regulars(): Internal[] {
    return [...this.workers.values()].filter((w) => !w.temporal);
  }

  private clearTemporales(): void {
    for (const [id, w] of this.workers) if (w.temporal) this.workers.delete(id);
    for (const [k, v] of this.agents) if (v.startsWith('asiento-')) this.agents.delete(k);
    this.seatsUsed = 0;
  }

  private set(w: Internal, patch: Partial<Pick<Internal, 'sala' | 'estado' | 'actividad' | 'paso'>>): void {
    const moved = (patch.sala && patch.sala !== w.sala) || (patch.estado && patch.estado !== w.estado);
    Object.assign(w, patch);
    if (moved) w.desde = this.now().toISOString();
  }

  private log(w: Internal, accion: string): void {
    w.acciones.push(accion);
    if (w.acciones.length > MAX_ACCIONES) w.acciones.splice(0, w.acciones.length - MAX_ACCIONES);
  }
}

