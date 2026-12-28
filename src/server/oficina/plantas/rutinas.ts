// Planta 3 «Rutinas»: cálculo de la próxima ejecución y un planificador desactivado por defecto.
// Al activarse, cada rutina vencida crea su tarea con `encargarTarea(origen: 'rutina')` y una clave
// anti-duplicados fija por rutina y día (el mensajeId es «rutina:fecha»), así que nunca se duplica.
// Las ejecuciones perdidas (servidor apagado) se saltan, salvo que la rutina pida recuperarlas.
// Las horas son locales. Los días van como en JS: 0 = domingo … 6 = sábado.

import type { DB } from '../../db/db';
import type { OfficeTaskOrigin } from '@shared/oficina';

export type FrecuenciaRutina = 'diaria' | 'semanal' | 'dias';

export interface ProgramacionRutina {
  /** «HH:MM» local. */
  hora: string;
  frecuencia: FrecuenciaRutina;
  /** semanal: se usa el primero; dias: todos. diaria: se ignora. */
  dias: number[];
}

/** Próxima ocurrencia estrictamente posterior a `desde`, o null si la programación no es válida. */
export function siguienteEjecucion(r: ProgramacionRutina, desde: Date): Date | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(r.hora);
  if (!m) return null;
  const validos = r.dias.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  const permitidos = r.frecuencia === 'diaria' ? null : new Set(r.frecuencia === 'semanal' ? validos.slice(0, 1) : validos);
  if (permitidos && permitidos.size === 0) return null;
  for (let i = 0; i <= 7; i++) {
    const c = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate() + i, Number(m[1]), Number(m[2]), 0, 0);
    if (c.getTime() > desde.getTime() && (!permitidos || permitidos.has(c.getDay()))) return c;
  }
  return null;
}

/** «2026-11-21» en hora local. */
export function fechaLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Lo que el planificador necesita del motor (la función real vive en la oficina). */
export interface PeticionRutina {
  planta: string;
  origen: Extract<OfficeTaskOrigin, 'rutina'>;
  instruccion: string;
  /** «<id de rutina>:<fecha>»: de aquí sale la idem_key. */
  mensajeId: string;
  perfil: 'claude' | 'gratuito';
  prioridad: number;
}
export type EncargarRutina = (p: PeticionRutina) => unknown;

interface FilaRutina {
  id: string;
  hora: string;
  frecuencia: FrecuenciaRutina;
  dias: string;
  instruccion: string;
  planta: string;
  perfil: 'claude' | 'gratuito';
  prioridad: number;
  recuperar_perdidas: number;
  siguiente: string | null;
}

export interface ResultadoTick {
  lanzadas: string[];
  saltadas: string[];
}

export interface OpcionesPlanificador {
  db: DB;
  encargarTarea: EncargarRutina;
  /** Desactivado por defecto: mientras la planta 3 no sea operativa no se lanza nada. */
  activo?: () => boolean;
  now?: () => Date;
  /** Una ejecución más vieja que esto se considera perdida. */
  toleranciaMs?: number;
}

const TOLERANCIA_POR_DEFECTO_MS = 10 * 60_000;

function diasDe(texto: string): number[] {
  try {
    const v = JSON.parse(texto);
    return Array.isArray(v) ? v.map(Number) : [];
  } catch {
    return [];
  }
}

export class PlanificadorRutinas {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly activo: () => boolean;
  private readonly now: () => Date;
  private readonly tolerancia: number;

  constructor(private readonly o: OpcionesPlanificador) {
    this.activo = o.activo ?? (() => false);
    this.now = o.now ?? (() => new Date());
    this.tolerancia = o.toleranciaMs ?? TOLERANCIA_POR_DEFECTO_MS;
  }

  /** Revisa las rutinas vencidas. Sin efecto si está desactivado. */
  tick(): ResultadoTick {
    const res: ResultadoTick = { lanzadas: [], saltadas: [] };
    if (!this.activo()) return res;
    const ahora = this.now();
    const filas = this.o.db
      .prepare('SELECT id, hora, frecuencia, dias, instruccion, planta, perfil, prioridad, recuperar_perdidas, siguiente FROM rutinas WHERE activa = 1')
      .all() as unknown as FilaRutina[];
    for (const r of filas) {
      const prog: ProgramacionRutina = { hora: r.hora, frecuencia: r.frecuencia, dias: diasDe(r.dias) };
      if (!r.siguiente) {
        // Recién activada: solo se programa, no se lanza nada con retraso.
        this.programar(r.id, siguienteEjecucion(prog, ahora));
        continue;
      }
      const prevista = new Date(r.siguiente);
      if (Number.isNaN(prevista.getTime()) || prevista.getTime() > ahora.getTime()) continue;
      const perdida = ahora.getTime() - prevista.getTime() > this.tolerancia;
      if (perdida && !r.recuperar_perdidas) {
        res.saltadas.push(r.id);
      } else {
        this.o.encargarTarea({
          planta: r.planta,
          origen: 'rutina',
          instruccion: r.instruccion,
          mensajeId: `${r.id}:${fechaLocal(prevista)}`,
          perfil: r.perfil,
          prioridad: r.prioridad,
        });
        res.lanzadas.push(r.id);
        this.o.db.prepare('UPDATE rutinas SET ultima = ?, updated_at = ? WHERE id = ?').run(prevista.toISOString(), ahora.toISOString(), r.id);
      }
      // Las perdidas intermedias no se acumulan: se salta a la próxima futura.
      this.programar(r.id, siguienteEjecucion(prog, ahora));
    }
    return res;
  }

  private programar(id: string, cuando: Date | null): void {
    this.o.db.prepare('UPDATE rutinas SET siguiente = ?, updated_at = ? WHERE id = ?').run(cuando ? cuando.toISOString() : null, this.now().toISOString(), id);
  }

  /** Empieza a revisar cada minuto. No hace nada útil mientras `activo()` sea falso. */
  iniciar(cadaMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (e) {
        console.error('[rutinas]', e instanceof Error ? e.message : e);
      }
    }, cadaMs);
    this.timer.unref?.();
  }

  parar(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
