// Fase 7, paso 7: avisos de la app de terminales para Atlas (voz, panel y Telegram).
// Reutiliza el almacén de avisos de la oficina (oficina/avisos.ts): Atlas los lee igual.
// Decidido (2026-11-19): «terminado» = una CLI acaba un turno de ≥ 1 min o el proceso se cierra con
// éxito (PowerShell solo al cerrarse); la tarea vinculada nunca se marca sola.
// Decidido (2026-11-26): por Telegram se avisa al terminar la tarea entera (cuando a la sesión solo le
// falta el commit, `soloFaltaCommit`, o, sin ese dato, al cerrarse con éxito), cuando un turno largo
// acaba esperando respuesta y cuando la terminal falla. Los permisos van con botones (terminalesTg).

import { ESTADOS_FINALES, type TerminalEvent, type TerminalSession, type TerminalStatus } from '@shared/terminales';
import type { AppContext } from '../context';
import { guardarAviso, type AvisoNuevo } from '../oficina/avisos';
import { aviso as conVoz, type TipoVoz } from '../telegram/voz';

/** Tiempo mínimo trabajando para que el fin de turno cuente como «terminado». */
export const TURNO_LARGO_MS = 60_000;
/** El mismo aviso de la misma terminal no se repite antes de esto (los estados a veces parpadean). */
export const PAUSA_REPETIDO_MS = 30_000;

/** Lo que el vigilante recuerda de cada terminal. */
export interface Seguimiento {
  estado: TerminalStatus;
  /** Desde cuándo trabaja sin parar (un permiso en medio no corta el turno). null = no trabaja. */
  trabajandoDesde: number | null;
}

/** Nuevo seguimiento tras un cambio de estado. */
export function seguir(antes: Seguimiento | undefined, estado: TerminalStatus, ahora: number): Seguimiento {
  if (estado === 'activa') {
    const seguia = antes && (antes.estado === 'activa' || antes.estado === 'permiso') && antes.trabajandoDesde !== null;
    return { estado, trabajandoDesde: seguia ? antes.trabajandoDesde : ahora };
  }
  if (estado === 'permiso') return { estado, trabajandoDesde: antes?.trabajandoDesde ?? null };
  return { estado, trabajandoDesde: null };
}

/**
 * Aviso que provoca un cambio de estado (null si no hay que avisar). Puro: se prueba sin procesos.
 * `tarea` = título de la tarea del dashboard vinculada, si la hay.
 */
export function avisoDeTerminal(
  s: Pick<TerminalSession, 'id' | 'nombre' | 'proveedor' | 'exitCode'>,
  antes: Seguimiento | undefined,
  estado: TerminalStatus,
  ahora: number,
  tarea: string | null,
): AvisoNuevo | null {
  if (antes?.estado === estado) return null;
  const quien = `La terminal ${s.nombre}${tarea ? ` (tarea «${tarea}»)` : ''}`;
  const aviso = (tipo: AvisoNuevo['tipo'], texto: string): AvisoNuevo => ({ tipo, terminal: s.id, texto, demo: false });
  switch (estado) {
    case 'permiso':
      return aviso('ayuda', `${quien} pide permiso.`);
    case 'esperando': {
      if (s.proveedor === 'powershell' || antes?.estado !== 'activa' || antes.trabajandoDesde === null) return null;
      return ahora - antes.trabajandoDesde >= TURNO_LARGO_MS ? aviso('terminado', `${quien} ha terminado y espera tu respuesta.`) : null;
    }
    case 'completada':
      return antes && ESTADOS_FINALES.includes(antes.estado) ? null : aviso('terminado', `${quien} se ha cerrado al acabar.`);
    case 'fallida':
      return aviso('error', `${quien} ha fallado${s.exitCode !== null && s.exitCode !== undefined ? ` (código ${s.exitCode})` : ''}.`);
    default:
      return null;
  }
}

/**
 * `soloFaltaCommit` de la sesión: true/false si el gestor ya lo da; undefined mientras no exista o si la
 * terminal no tiene lista de tareas (`progreso: null`, p. ej. PowerShell o Codex): entonces cuenta el cierre.
 */
export function soloFaltaCommit(s: object): boolean | undefined {
  const o = s as { soloFaltaCommit?: unknown; progreso?: unknown };
  if ('progreso' in o && o.progreso === null) return undefined;
  return typeof o.soloFaltaCommit === 'boolean' ? o.soloFaltaCommit : undefined;
}

/** Lo que el vigilante necesita del gestor de terminales (así se prueba sin procesos). */
export interface FuenteTerminales {
  on(fn: (ev: TerminalEvent) => void): () => void;
  state(): { sesiones: TerminalSession[] };
}

/**
 * Vigila las terminales: guarda cada aviso para Atlas y lo manda por Telegram.
 * `telegram` null = sin Telegram (pruebas, o si no está configurado).
 */
export class TerminalNotifier {
  private readonly seg = new Map<string, Seguimiento>();
  private readonly ultimo = new Map<string, number>();
  /** Último `soloFaltaCommit` visto de cada sesión (para avisar solo al pasar de false a true). */
  private readonly commit = new Map<string, boolean>();
  private readonly off: () => void;

  constructor(
    private ctx: AppContext,
    private fuente: FuenteTerminales,
    private telegram: ((text: string) => Promise<void>) | null,
    private tituloTarea: (taskId: string) => string | null,
    private ahora: () => number = Date.now,
  ) {
    for (const s of fuente.state().sesiones) {
      this.seg.set(s.id, seguir(undefined, s.estado, this.ahora()));
      const c = soloFaltaCommit(s);
      if (c !== undefined) this.commit.set(s.id, c);
    }
    this.off = fuente.on((ev) => {
      if (ev.tipo === 'estado') {
        this.cambio(ev.sesionId, ev.estado);
        const s = this.fuente.state().sesiones.find((x) => x.id === ev.sesionId);
        if (s) this.revisarCommit(s);
      } else if (ev.tipo === 'actualizada' || ev.tipo === 'creada') this.revisarCommit(ev.sesion);
      else if (ev.tipo === 'progreso') {
        const s = this.fuente.state().sesiones.find((x) => x.id === ev.sesionId);
        if (s) this.revisarCommit({ ...s, progreso: ev.progreso, soloFaltaCommit: ev.soloFaltaCommit } as TerminalSession);
      }
      else if (ev.tipo === 'cerrada') {
        this.seg.delete(ev.sesionId);
        this.commit.delete(ev.sesionId);
        for (const k of [...this.ultimo.keys()]) if (k.startsWith(`${ev.sesionId}:`)) this.ultimo.delete(k);
      }
    });
  }

  private cambio(id: string, estado: TerminalStatus): void {
    const ahora = this.ahora();
    const antes = this.seg.get(id);
    this.seg.set(id, seguir(antes, estado, ahora));
    const s = this.fuente.state().sesiones.find((x) => x.id === id);
    if (!s) return;
    let tarea: string | null = null;
    try {
      tarea = s.taskId ? this.tituloTarea(s.taskId) : null;
    } catch {
      /* sin título: el aviso sale igual */
    }
    const a = avisoDeTerminal(s, antes, estado, ahora, tarea);
    if (!a) return;
    const clave = `${id}:${a.tipo}`;
    const previo = this.ultimo.get(clave);
    if (previo !== undefined && ahora - previo < PAUSA_REPETIDO_MS) return;
    this.ultimo.set(clave, ahora);
    guardarAviso(this.ctx, a);
    // Sin el dato del commit, el cierre con éxito es lo único que cuenta como «tarea entera terminada».
    if (estado === 'completada' && soloFaltaCommit(s) === undefined) this.enviar('✅', 'hecho', a.texto);
    else if (estado === 'fallida') this.enviar('❌', 'fallo', a.texto);
    // Si solo falta el commit ya sale el aviso de tarea terminada: no se duplica.
    else if (estado === 'esperando' && soloFaltaCommit(s) !== true) this.enviar('💬', 'ayuda', a.texto);
  }

  /** Avisa (panel y Telegram) cuando la sesión pasa a «solo le falta el commit». */
  private revisarCommit(s: TerminalSession): void {
    const ahora = soloFaltaCommit(s);
    if (ahora === undefined) return;
    const antes = this.commit.get(s.id);
    this.commit.set(s.id, ahora);
    if (!ahora || antes === true) return;
    let tarea: string | null = null;
    try {
      tarea = s.taskId ? this.tituloTarea(s.taskId) : null;
    } catch {
      /* sin título */
    }
    const texto = `La terminal ${s.nombre}${tarea ? ` (tarea «${tarea}»)` : ''} ha terminado la tarea: solo le falta el commit.`;
    guardarAviso(this.ctx, { tipo: 'terminado', terminal: s.id, texto, demo: false });
    this.enviar('✅', 'hecho', texto);
  }

  private enviar(emoji: string, tipo: TipoVoz, texto: string): void {
    this.telegram?.(conVoz(emoji, tipo, texto)).catch((err) => console.error('[terminales] no se pudo avisar por Telegram:', (err as Error).message));
  }

  dispose(): void {
    this.off();
  }
}
