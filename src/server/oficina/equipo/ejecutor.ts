// Ejecuta el plan de subagentes de una tarea como un grafo de dependencias.
// - Semáforo global (OFICINA_MAX_PARALELO, 6): entre todas las tareas nunca corren más de 6 a la vez.
// - Máximo de agentes por tarea (OFICINA_MAX_AGENTES_TAREA, 8).
// - Tope de tokens por tarea (OFICINA_TOPE_TOKENS_TAREA, 800000): al llegar se pregunta si seguir; mientras no
//   haya respuesta no se lanzan agentes nuevos. Con un «no», o al pasar de 1,5 veces el tope, se aborta todo.
//   Sin quien pregunte (`alTope`), al superarlo se aborta directamente.
// - Un agente con dependencias sin terminar queda en `esperando` (dependencia real) y recibe sus resultados.
// - Como mucho 2 revisiones por agente.
// - Los ids de agente son `<tarea>:<id del plan>`: reanudar o repetir el mismo plan reutiliza los
//   resultados ya terminados y solo relanza los que faltan.

import { leerEspecialista } from './especialistas';
import type { OfficeAgent, OfficeTask } from '@shared/oficina';
import type { TaskBus } from '../tareas/bus';
import { AbortadoError, type Corredor } from './corredores';
import { MAX_AGENTES_POR_DEFECTO, validarPlan, type EsGratuitoFn, type Subtarea } from './plan';

export const MAX_PARALELO_POR_DEFECTO = 6;
export const TOPE_TOKENS_POR_DEFECTO = 800_000;
/** Cuánto puede pasarse del tope mientras Dani no contesta (los agentes que ya corrían). */
const MARGEN_SIN_RESPUESTA = 1.5;
export const MAX_REVISIONES = 2;
/** Lo que se devuelve al coordinador de cada resultado (el completo queda en la base de datos). */
const MAX_RESULTADO_COORDINADOR = 15_000;

function entero(valor: string | undefined, porDefecto: number): number {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : porDefecto;
}

/** El entorno puede bajar los límites, nunca subirlos por encima de 6 en paralelo y 8 agentes por tarea. */
export function configEjecutor(env: Record<string, string | undefined> = process.env) {
  return {
    maxParalelo: Math.min(entero(env.OFICINA_MAX_PARALELO, MAX_PARALELO_POR_DEFECTO), MAX_PARALELO_POR_DEFECTO),
    maxAgentes: Math.min(entero(env.OFICINA_MAX_AGENTES_TAREA, MAX_AGENTES_POR_DEFECTO), MAX_AGENTES_POR_DEFECTO),
    topeTokens: entero(env.OFICINA_TOPE_TOKENS_TAREA, TOPE_TOKENS_POR_DEFECTO),
  };
}

/** Semáforo de huecos: `tomar` espera hueco y devuelve la función que lo libera. */
export class Semaforo {
  private libres: number;
  private cola: (() => void)[] = [];
  private enUso = 0;
  /** Máximo de huecos ocupados a la vez desde que se creó (para pruebas y diagnóstico). */
  maximoObservado = 0;

  constructor(readonly max: number) {
    this.libres = Math.max(1, max);
  }

  get activos(): number {
    return this.enUso;
  }

  async tomar(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw new AbortadoError();
    if (this.libres > 0) this.libres--;
    else {
      await new Promise<void>((resolve, reject) => {
        const turno = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        const onAbort = () => {
          this.cola = this.cola.filter((f) => f !== turno);
          reject(new AbortadoError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.cola.push(turno);
      });
    }
    this.enUso++;
    this.maximoObservado = Math.max(this.maximoObservado, this.enUso);
    let liberado = false;
    return () => {
      if (liberado) return;
      liberado = true;
      this.enUso--;
      const siguiente = this.cola.shift();
      if (siguiente) siguiente();
      else this.libres++;
    };
  }
}

export interface OpcionesEjecutor {
  bus: TaskBus;
  /** Corredor para cada modelo del plan. */
  corredor: (modelo: string) => Corredor;
  /** Carpeta de trabajo de los subagentes. */
  cwd: string;
  semaforo?: Semaforo;
  maxAgentes?: number;
  topeTokens?: number;
  esGratuito?: EsGratuitoFn;
  /** Pregunta si seguir al llegar al tope; `extra` son los tokens que se añadirían. */
  alTope?: (tareaId: string, tokens: number, tope: number, extra: number, signal: AbortSignal) => Promise<boolean>;
}

export interface ResumenAgente {
  id: string;
  agenteId: string;
  rol: string;
  modelo: string;
  estado: OfficeAgent['estado'];
  resultado: string | null;
  error: string | null;
  revisiones: number;
}

export type ResultadoEquipo =
  | { ok: true; agentes: ResumenAgente[]; tokens: number; tope: number; restante: number; cortado: string | null }
  | { ok: false; errores: string[] };

interface Checkpoint {
  plan?: Subtarea[];
}

export class Ejecutor {
  readonly semaforo: Semaforo;
  private readonly maxAgentes: number;
  private readonly topeDefecto: number;
  /** Un AbortController por tarea: cortar la tarea aborta todos sus agentes. */
  private readonly cortes = new Map<string, { ctrl: AbortController; motivo: string | null }>();

  constructor(private readonly o: OpcionesEjecutor) {
    const cfg = configEjecutor();
    this.semaforo = o.semaforo ?? new Semaforo(cfg.maxParalelo);
    this.maxAgentes = Math.min(o.maxAgentes ?? cfg.maxAgentes, MAX_AGENTES_POR_DEFECTO);
    this.topeDefecto = o.topeTokens ?? cfg.topeTokens;
  }

  static agenteId(tareaId: string, planId: string): string {
    return `${tareaId}:${planId}`;
  }

  private get store() {
    return this.o.bus.store;
  }

  tope(tarea: OfficeTask): number {
    return tarea.topeTokens ?? this.topeDefecto;
  }

  private corte(tareaId: string) {
    let c = this.cortes.get(tareaId);
    if (!c || (c.ctrl.signal.aborted && c.motivo === null)) {
      c = { ctrl: new AbortController(), motivo: null };
      this.cortes.set(tareaId, c);
    }
    return c;
  }

  /** Aborta todos los agentes en marcha de la tarea (cancelación, tope de tokens, apagado). */
  cortar(tareaId: string, motivo: string): void {
    const c = this.corte(tareaId);
    if (c.motivo) return;
    c.motivo = motivo;
    c.ctrl.abort();
  }

  /** Olvida el corte de una tarea (al reanudarla). */
  rearmar(tareaId: string): void {
    this.olvidarPregunta(tareaId);
    this.cortes.delete(tareaId);
  }

  /** Preguntas del tope sin contestar: una por tarea, compartida por todos los que esperan. */
  private readonly preguntas = new Map<string, { ctrl: AbortController; respuesta: Promise<boolean> }>();

  /** Cierra la tarjeta del tope de una tarea que ya acabó. */
  olvidarPregunta(tareaId: string): void {
    this.preguntas.get(tareaId)?.ctrl.abort();
    this.preguntas.delete(tareaId);
  }

  /** ¿Puede la tarea seguir gastando? Al llegar al tope pregunta (y lo amplía) o la corta. */
  private async permiteSeguir(tareaId: string): Promise<boolean> {
    const c = this.corte(tareaId);
    if (c.motivo) return false;
    const t = this.store.tarea(tareaId);
    if (!t) return false;
    const tope = this.tope(t);
    if (t.tokens < tope) return true;
    if (!this.o.alTope) {
      this.cortar(tareaId, `tope de tokens superado (${tope})`);
      return false;
    }
    let p = this.preguntas.get(tareaId);
    if (!p) {
      const ctrl = new AbortController();
      const respuesta = this.o
        .alTope(tareaId, t.tokens, tope, this.topeDefecto, AbortSignal.any([c.ctrl.signal, ctrl.signal]))
        .then((ok) => {
          this.preguntas.delete(tareaId);
          if (ctrl.signal.aborted || c.motivo) return false;
          if (ok) this.store.actualizarTarea(tareaId, { topeTokens: (this.store.tarea(tareaId)?.tokens ?? tope) + this.topeDefecto });
          else this.cortar(tareaId, `tope de tokens superado (${tope})`);
          return ok;
        });
      p = { ctrl, respuesta };
      this.preguntas.set(tareaId, p);
    }
    return p.respuesta;
  }

  /** Tras sumar tokens a mitad de un turno. Devuelve «gastado de tope» si hay que cortar ya; si no, pregunta aparte. */
  vigilarTope(tareaId: string, total: number): string | null {
    const t = this.store.tarea(tareaId);
    if (!t) return null;
    const tope = this.tope(t);
    if (total <= tope) return null;
    if (!this.o.alTope || total > tope * MARGEN_SIN_RESPUESTA) {
      const motivo = `${total} de ${tope}`;
      this.cortar(tareaId, `tope de tokens superado (${motivo})`);
      return motivo;
    }
    void this.permiteSeguir(tareaId);
    return null;
  }

  /** Valida el plan, crea (o reutiliza) las filas de `oficina_agentes` y lo ejecuta. Espera a que acabe. */
  async lanzar(tareaId: string, entrada: unknown): Promise<ResultadoEquipo> {
    const v = validarPlan(entrada, { maxAgentes: this.maxAgentes, esGratuito: this.o.esGratuito });
    if (!v.ok) return v;
    const tarea = this.store.tarea(tareaId);
    if (!tarea) return { ok: false, errores: ['la tarea no existe'] };
    if (['terminada', 'fallida', 'cancelada'].includes(tarea.estado)) return { ok: false, errores: [`la tarea ya está ${tarea.estado}`] };
    const c = this.corte(tareaId);
    if (c.motivo) return { ok: false, errores: [`la tarea está cortada: ${c.motivo}`] };
    if (!(await this.permiteSeguir(tareaId))) return { ok: false, errores: [`se ha alcanzado el tope de tokens de la tarea (${this.tope(tarea)})`] };
    const desconocidos = v.plan.filter((s) => s.especialista && !leerEspecialista(this.o.cwd, s.especialista));
    if (desconocidos.length) return { ok: false, errores: desconocidos.map((s) => `${s.id}: no existe el especialista «${s.especialista}»`) };

    // El plan se guarda en el checkpoint: reanudar y pedir_revision lo leen de ahí.
    const previo = (tarea.checkpoint ?? {}) as Checkpoint;
    const planes = new Map((previo.plan ?? []).map((s) => [s.id, s]));
    for (const s of v.plan) planes.set(s.id, s);
    this.store.actualizarTarea(tareaId, { checkpoint: { ...previo, plan: [...planes.values()] } });

    const porId = new Map(v.plan.map((s) => [s.id, s]));
    for (const id of v.orden) this.prepararFila(tarea, porId.get(id)!);

    const promesas = new Map<string, Promise<OfficeAgent | null>>();
    for (const id of v.orden) {
      const s = porId.get(id)!;
      const deps = s.depende_de.map((d) => promesas.get(d)!);
      promesas.set(id, this.correrCuandoToque(tarea, s, deps));
    }
    await Promise.all(promesas.values());
    return this.resumen(tareaId, v.plan.map((s) => s.id));
  }

  /** Relanza un agente ya ejecutado con las indicaciones del coordinador (máximo 2 veces). */
  async revisar(tareaId: string, agente: string, indicaciones: string): Promise<ResultadoEquipo> {
    const tarea = this.store.tarea(tareaId);
    if (!tarea) return { ok: false, errores: ['la tarea no existe'] };
    const planId = agente.startsWith(`${tareaId}:`) ? agente.slice(tareaId.length + 1) : agente;
    const fila = this.store.agente(Ejecutor.agenteId(tareaId, planId));
    const s = ((tarea.checkpoint ?? {}) as Checkpoint).plan?.find((p) => p.id === planId);
    if (!fila || !s) return { ok: false, errores: [`no existe el agente «${agente}» en esta tarea`] };
    if (fila.estado !== 'terminado' && fila.estado !== 'fallido') return { ok: false, errores: [`el agente ${planId} está ${fila.estado}: solo se revisa uno ya terminado o fallido`] };
    if (fila.revisiones >= MAX_REVISIONES) return { ok: false, errores: [`el agente ${planId} ya tiene ${MAX_REVISIONES} revisiones (máximo)`] };
    const c = this.corte(tareaId);
    if (c.motivo) return { ok: false, errores: [`la tarea está cortada: ${c.motivo}`] };
    if (!(await this.permiteSeguir(tareaId))) return { ok: false, errores: [`se ha alcanzado el tope de tokens de la tarea (${this.tope(tarea)})`] };
    const extra =`\n\n## Revisión pedida por el coordinador (${fila.revisiones + 1}/${MAX_REVISIONES})\n${indicaciones.trim()}\n\n## Tu resultado anterior\n${fila.resultado ?? fila.error ?? '(sin resultado)'}`;
    this.o.bus.estadoAgente(fila.id, 'pendiente', { revisiones: fila.revisiones + 1, error: null }, 'revisión pedida');
    await this.ejecutarAgente(tarea, s, extra);
    return this.resumen(tareaId, [planId]);
  }

  private prepararFila(tarea: OfficeTask, s: Subtarea): void {
    const id = Ejecutor.agenteId(tarea.id, s.id);
    const dependeDe = s.depende_de.map((d) => Ejecutor.agenteId(tarea.id, d));
    const existente = this.store.agente(id);
    const estadoInicial = dependeDe.length ? 'esperando' : 'pendiente';
    if (!existente) {
      this.o.bus.crearAgente({ id, tareaId: tarea.id, rol: s.rol, puesto: s.puesto ?? s.rol, modelo: s.modelo, skill: s.skill ?? null, dependeDe, instruccion: s.instruccion, estado: estadoInicial });
      return;
    }
    if (this.reutilizable(existente, s)) return;
    this.o.bus.estadoAgente(id, estadoInicial, { instruccion: s.instruccion, modelo: s.modelo, error: null, resultado: null }, 'relanzado');
  }

  /** Un agente terminado con la misma instrucción y modelo no se vuelve a ejecutar. */
  private reutilizable(a: OfficeAgent, s: Subtarea): boolean {
    // «or:auto» se guarda como el gratuito que respondió («or:<id>»): cuenta como el mismo modelo.
    const mismoModelo = a.modelo === s.modelo || (s.modelo === 'or:auto' && a.modelo.startsWith('or:'));
    return a.estado === 'terminado' && a.instruccion === s.instruccion && mismoModelo;
  }

  private async correrCuandoToque(tarea: OfficeTask, s: Subtarea, deps: Promise<OfficeAgent | null>[]): Promise<OfficeAgent | null> {
    const id = Ejecutor.agenteId(tarea.id, s.id);
    const actual = this.store.agente(id);
    if (actual && this.reutilizable(actual, s)) return actual;
    const hechas = await Promise.all(deps);
    const fallida = hechas.find((d) => d?.estado !== 'terminado');
    if (fallida !== undefined) {
      return this.o.bus.estadoAgente(id, 'cancelado', { error: `su dependencia ${fallida?.rol ?? ''} no terminó` }, 'dependencia sin terminar');
    }
    let extra = '';
    if (hechas.length) {
      extra = `\n\n## Resultados de tus dependencias\n${hechas.map((d) => `### ${d!.rol}\n${d!.resultado ?? ''}`).join('\n\n')}`;
      if (this.store.agente(id)?.estado === 'esperando') this.o.bus.estadoAgente(id, 'pendiente', {}, 'dependencias terminadas');
    }
    return this.ejecutarAgente(tarea, s, extra);
  }

  private async ejecutarAgente(tarea: OfficeTask, s: Subtarea, extra: string): Promise<OfficeAgent | null> {
    const id = Ejecutor.agenteId(tarea.id, s.id);
    const { ctrl } = this.corte(tarea.id);
    let liberar: (() => void) | null = null;
    try {
      // La pregunta del tope se espera sin ocupar un hueco: otros pisos siguen trabajando.
      for (;;) {
        if (!(await this.permiteSeguir(tarea.id))) throw new AbortadoError();
        liberar = await this.semaforo.tomar(ctrl.signal);
        const t = this.store.tarea(tarea.id)!;
        if (t.tokens < this.tope(t)) break;
        liberar();
        liberar = null;
      }
      this.o.bus.estadoAgente(id, 'ejecutando', {}, s.modelo);
      const antes = this.store.agente(id)!;
      const ficha = s.especialista ? leerEspecialista(this.o.cwd, s.especialista) : null;
      const especialidad = ficha ? `## Tu especialidad\n${ficha.instrucciones}\n\n` : '';
      const instruccion = `${especialidad}## Instrucción original de Dani\n${tarea.instruccion}\n\n## Tu parte\n${s.instruccion}${extra}`;
      let informados = 0;
      const sumar = (n: number) => {
        informados += n;
        this.vigilarTope(tarea.id, this.o.bus.sumarTokens(tarea.id, n));
      };
      const salida = await this.o.corredor(s.modelo).ejecutar({
        agenteId: id,
        modelo: s.modelo,
        rol: s.rol,
        instruccion,
        herramientas: s.herramientas,
        skill: s.skill,
        cwd: this.o.cwd,
        signal: ctrl.signal,
        alHerramienta: (h, t) => {
          this.o.bus.herramientaAgente(id, h, t);
        },
        alUso: (n) => {
          if (n > 0) sumar(n);
        },
      });
      // Si el corredor no fue informando (o se quedó corto), se cuadra con su total final.
      const falta = salida.tokensIn + salida.tokensOut - informados;
      if (falta > 0) sumar(falta);
      return this.o.bus.estadoAgente(
        id,
        'terminado',
        {
          resultado: salida.resultado,
          tokensIn: antes.tokensIn + salida.tokensIn,
          tokensOut: antes.tokensOut + salida.tokensOut,
          coste: antes.coste + salida.coste,
          ...(salida.modeloUsado && salida.modeloUsado !== s.modelo ? { modelo: salida.modeloUsado } : {}),
        },
        `${salida.tokensIn + salida.tokensOut} tokens`,
      );
    } catch (err) {
      const motivo = this.cortes.get(tarea.id)?.motivo;
      if (err instanceof AbortadoError || ctrl.signal.aborted) {
        return this.o.bus.estadoAgente(id, 'cancelado', { error: motivo ?? 'detenido' }, motivo ?? 'detenido');
      }
      const msg = ((err as Error)?.message ?? 'error desconocido').slice(0, 500);
      return this.o.bus.estadoAgente(id, 'fallido', { error: msg }, msg);
    } finally {
      liberar?.();
    }
  }

  private resumen(tareaId: string, ids: string[]): ResultadoEquipo {
    const tarea = this.store.tarea(tareaId)!;
    const tope = this.tope(tarea);
    const agentes = ids.map((planId): ResumenAgente => {
      const a = this.store.agente(Ejecutor.agenteId(tareaId, planId))!;
      return {
        id: planId,
        agenteId: a.id,
        rol: a.rol,
        modelo: a.modelo,
        estado: a.estado,
        resultado: a.resultado ? a.resultado.slice(0, MAX_RESULTADO_COORDINADOR) : null,
        error: a.error,
        revisiones: a.revisiones,
      };
    });
    return { ok: true, agentes, tokens: tarea.tokens, tope, restante: Math.max(0, tope - tarea.tokens), cortado: this.cortes.get(tareaId)?.motivo ?? null };
  }
}
