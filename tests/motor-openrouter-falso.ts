// Piezas falsas para probar AtlasOpenRouterEngine sin red: chat de OpenRouter guionizado, rotador real
// con almacén en memoria, oficina y bus de tareas sobre SQLite en memoria.

import type { AtlasChatState } from '@shared/atlas';
import type { OfficeState } from '@shared/oficina';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import type { AtlasMotor, EncargoTarea, OfficeLink, ResultadoEncargo } from '../src/server/engine/engine';
import { AtlasOpenRouterEngine, type ChatFn } from '../src/server/atlas-motor/motor-openrouter';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { TaskBus } from '../src/server/oficina/tareas/bus';
import { AlmacenMemoria } from '../src/server/openrouter/almacen';
import type { LlamadaHerramienta, MensajeChat, PeticionChat, RespuestaChat } from '../src/server/openrouter/cliente';
import { Rotador } from '../src/server/openrouter/rotador';

/** Lo que responde el chat falso en una llamada: texto, llamadas a herramientas o un error. */
export type Paso = { texto: string } | { herramientas: { nombre: string; args: Record<string, unknown> }[] } | { error: Error };

export function chatFalso(guion: (p: PeticionChat, n: number) => Paso) {
  const peticiones: PeticionChat[] = [];
  let n = 0;
  const fn: ChatFn = async (p) => {
    peticiones.push(structuredClone(p));
    const paso = guion(p, n++);
    if ('error' in paso) throw paso.error;
    const mensaje: MensajeChat =
      'texto' in paso
        ? { role: 'assistant', content: paso.texto }
        : {
            role: 'assistant',
            content: null,
            tool_calls: paso.herramientas.map(
              (h, i): LlamadaHerramienta => ({ id: `llamada-${n}-${i}`, type: 'function', function: { name: h.nombre, arguments: JSON.stringify(h.args) } }),
            ),
          };
    const r: RespuestaChat = { modelo: p.model, mensaje, finish: 'stop', limites: {} };
    return r;
  };
  return { fn, peticiones };
}

export function oficinaFalsa(bus: TaskBus) {
  const encargos: EncargoTarea[] = [];
  const office: OfficeLink = {
    state: () => ({ floors: [] }) as unknown as OfficeState,
    encargar: () => ({ ok: false, error: 'no se usa' }),
    encargarTarea: (p): ResultadoEncargo => {
      encargos.push(p);
      const { tarea, nueva } = bus.crearTarea({ planta: p.planta, origen: p.origen, instruccion: p.instruccion, textoOriginal: p.textoOriginal, mensajeId: p.mensajeId });
      return { ok: true, tareaId: tarea.id, nueva };
    },
  };
  return { office, encargos };
}

/** Motor Claude falso para la reserva. */
export function reservaFalsa(respuesta: string | Error = 'Te contesto yo, Claude, de reserva.') {
  const enviados: string[] = [];
  const st: AtlasChatState = { status: 'idle', messages: [], pending: [], costUsd: 0, error: null };
  const motor: AtlasMotor = {
    busy: false,
    state: () => st,
    subscribe: () => () => undefined,
    send: async (t) => {
      enviados.push(t);
      if (respuesta instanceof Error) throw respuesta;
      return respuesta;
    },
    answer: () => false,
    stop: async () => undefined,
    reset: () => undefined,
    shutdown: () => undefined,
    linkOffice: () => undefined,
    linkTerminales: () => undefined,
  };
  return { motor, enviados };
}

export interface Montaje {
  ctx: AppContext;
  motor: AtlasOpenRouterEngine;
  bus: TaskBus;
  peticiones: PeticionChat[];
  encargos: EncargoTarea[];
  almacenOR: AlmacenMemoria;
}

export function montar(guion: (p: PeticionChat, n: number) => Paso, o: { modelos?: string[]; reserva?: AtlasMotor; reservaActiva?: boolean; ahora?: () => number } = {}): Montaje {
  const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
  const almacenOR = new AlmacenMemoria();
  const modelos = o.modelos ?? ['a/modelo-a:free', 'b/modelo-b:free', 'c/modelo-c:free'];
  const rotador = new Rotador(() => modelos, almacenOR, { ahora: o.ahora });
  const { fn, peticiones } = chatFalso(guion);
  const bus = new TaskBus(new TaskStore(ctx.db, () => ctx.now()));
  const { office, encargos } = oficinaFalsa(bus);
  const motor = new AtlasOpenRouterEngine(ctx, {
    rotador,
    chat: fn,
    reserva: o.reserva ?? null,
    reservaActiva: () => o.reservaActiva ?? false,
    permissionTimeoutMs: 2000,
  });
  motor.linkOffice(office);
  motor.linkTareas(bus);
  return { ctx, motor, bus, peticiones, encargos, almacenOR };
}

export const tick = () => new Promise((r) => setTimeout(r, 5));

/** Espera a que haya una tarjeta de permiso pendiente. */
export async function esperarTarjeta(motor: AtlasOpenRouterEngine) {
  for (let i = 0; i < 100; i++) {
    const p = motor.state().pending[0];
    if (p) return p;
    await tick();
  }
  throw new Error('no apareció la tarjeta de permiso');
}
