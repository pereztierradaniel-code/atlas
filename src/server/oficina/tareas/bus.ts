// Bus de tareas de la oficina: primero se escribe en la base de datos (TaskStore) y después se emite.
// Así quien escucha (avisos, interfaz en vivo, Atlas) siempre encuentra en SQLite lo que se le anuncia.

import { EventEmitter } from 'node:events';
import type { OfficeAgent, OfficeAgentStatus, OfficeTask, OfficeTaskStatus } from '@shared/oficina';
import type { CambiosAgente, CambiosTarea, NuevaTarea, NuevoAgente, TaskStore } from './almacen';

export interface TaskBusEvents {
  'tarea:creada': { tarea: OfficeTask };
  'tarea:estado': { tarea: OfficeTask; antes: OfficeTaskStatus };
  'agente:estado': { agente: OfficeAgent; antes: OfficeAgentStatus | null };
  'tarea:terminada': { tarea: OfficeTask };
  'tarea:fallida': { tarea: OfficeTask };
  /** Un subagente usa una herramienta (WebSearch, Read...) o informa de un paso. */
  'agente:herramienta': { agente: OfficeAgent; herramienta: string; texto: string };
}

export type TaskBusEvent = keyof TaskBusEvents;

export class TaskBus {
  private readonly emitter = new EventEmitter();

  constructor(readonly store: TaskStore) {
    this.emitter.setMaxListeners(50);
  }

  /** Escucha un evento. Devuelve la función para dejar de escuchar. */
  on<E extends TaskBusEvent>(evento: E, fn: (datos: TaskBusEvents[E]) => void): () => void {
    this.emitter.on(evento, fn);
    return () => this.emitter.off(evento, fn);
  }

  /** Un oyente que falla no rompe la escritura ni a los demás oyentes. */
  private emit<E extends TaskBusEvent>(evento: E, datos: TaskBusEvents[E]): void {
    for (const fn of this.emitter.listeners(evento)) {
      try {
        (fn as (d: TaskBusEvents[E]) => void)(datos);
      } catch (err) {
        console.error(`[oficina] oyente de «${evento}» falló:`, err);
      }
    }
  }

  /** Crea la tarea (o devuelve la existente con la misma clave). Solo avisa si es nueva. */
  crearTarea(t: NuevaTarea): { tarea: OfficeTask; nueva: boolean } {
    const r = this.store.crearTarea(t);
    if (r.nueva) {
      this.store.registrarEvento(r.tarea.id, null, 'creada', r.tarea.instruccion.slice(0, 500));
      this.emit('tarea:creada', { tarea: r.tarea });
    }
    return r;
  }

  /** Cambia el estado de la tarea. Si queda terminada o fallida, también emite ese evento. */
  estadoTarea(id: string, estado: OfficeTaskStatus, cambios: CambiosTarea = {}, texto = ''): OfficeTask | null {
    const antes = this.store.tarea(id);
    if (!antes) return null;
    const tarea = this.store.cambiarEstadoTarea(id, estado, cambios);
    if (!tarea) return null;
    this.store.registrarEvento(id, null, `estado:${estado}`, texto);
    this.emit('tarea:estado', { tarea, antes: antes.estado });
    if (estado === 'terminada' && antes.estado !== 'terminada') this.emit('tarea:terminada', { tarea });
    if (estado === 'fallida' && antes.estado !== 'fallida') this.emit('tarea:fallida', { tarea });
    return tarea;
  }

  crearAgente(a: NuevoAgente): OfficeAgent {
    const agente = this.store.crearAgente(a);
    this.store.registrarEvento(agente.tareaId, agente.id, `estado:${agente.estado}`, agente.rol);
    this.emit('agente:estado', { agente, antes: null });
    return agente;
  }

  estadoAgente(id: string, estado: OfficeAgentStatus, cambios: CambiosAgente = {}, texto = ''): OfficeAgent | null {
    const antes = this.store.agente(id);
    if (!antes) return null;
    const agente = this.store.cambiarEstadoAgente(id, estado, cambios);
    if (!agente) return null;
    this.store.registrarEvento(agente.tareaId, id, `estado:${estado}`, texto);
    this.emit('agente:estado', { agente, antes: antes.estado });
    return agente;
  }

  /** Herramienta que usa un subagente: se guarda en el historial y se emite. */
  herramientaAgente(id: string, herramienta: string, texto = ''): OfficeAgent | null {
    const agente = this.store.agente(id);
    if (!agente) return null;
    this.store.registrarEvento(agente.tareaId, id, `herramienta:${herramienta}`.slice(0, 80), texto.slice(0, 500));
    this.emit('agente:herramienta', { agente, herramienta, texto });
    return agente;
  }

  /** Cambia campos de un agente sin cambiar su estado (tokens, modelo...). Emite `agente:estado` sin cambio. */
  actualizarAgente(id: string, cambios: CambiosAgente): OfficeAgent | null {
    const agente = this.store.actualizarAgente(id, cambios);
    if (agente) this.emit('agente:estado', { agente, antes: agente.estado });
    return agente;
  }

  /** Suma tokens a la tarea y devuelve el total (sin evento: no es un cambio de estado). */
  sumarTokens(tareaId: string, n: number): number {
    return this.store.sumarTokens(tareaId, n);
  }
}
