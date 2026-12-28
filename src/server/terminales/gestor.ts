// Gestor de procesos de la app de terminales (paso 3): arranca las CLIs en un pseudoterminal (node-pty,
// ConPTY en Windows), guarda su salida en un búfer circular en memoria, detecta su estado y las cierra
// sin dejar procesos huérfanos. La base de datos solo guarda la sesión (nunca la salida).
// Cerrar la pestaña en la interfaz solo la oculta: el proceso sigue hasta que se pulsa «Terminar».

import { execFile, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import {
  MAX_SESIONES,
  botonPorId,
  esfuerzoValido,
  proveedorPorId,
  type InventarioCarga,
  type NuevaTerminal,
  type PerfilCarga,
  type ProgresoTareas,
  type ProviderId,
  type TerminalEvent,
  type TerminalResumen,
  type TerminalSession,
  type TerminalStatus,
  type TerminalesEstado,
} from '@shared/terminales';
import { acumularServidores, detectarServidores } from '@shared/servidores';
import { ApiError } from '../http';
import { BufferCircular, type Lectura } from './buffer';
import { validarCarpeta } from './carpetas';
import { buscarSesionCodex, carpetaCodexPorDefecto } from './codex';
import { detectarEstado, vistaCorta } from './estados';
import { fuentesReales, leerInventario, normalizarPerfil } from './perfiles';
import { LectorProgreso } from './progreso';
import { construirArranque, disponibilidad, ejecutablesPorDefecto, type Ejecutables } from './proveedores';
import { leerRol, type FichaRol } from './roles';
import type { TerminalStore } from './sesiones';
import { crearWorktree, gitReal, mismoRepo, raizRepo, type Git } from './worktree';

const requerir = createRequire(import.meta.url);

/** Lo mínimo que se usa de un pseudoterminal (node-pty o uno falso en las pruebas). */
export interface Pty {
  readonly pid: number;
  onData(fn: (datos: string) => void): unknown;
  onExit(fn: (e: { exitCode: number }) => void): unknown;
  write(datos: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export type Spawner = (archivo: string, args: string[], op: { cwd: string; env: Record<string, string>; cols: number; rows: number }) => Pty;

/** Copia de la pantalla en el servidor (para la mini vista y la detección de estados). */
export interface Pantalla {
  escribir(datos: string): void;
  redimensionar(cols: number, rows: number): void;
  lineas(): string[];
  cerrar(): void;
}

export const spawnerReal: Spawner = (archivo, args, op) => {
  const pty = requerir('node-pty') as typeof import('node-pty');
  return pty.spawn(archivo, args, { name: 'xterm-256color', cwd: op.cwd, env: op.env, cols: op.cols, rows: op.rows, useConpty: true });
};

export function pantallaReal(cols: number, rows: number): Pantalla {
  const { Terminal } = requerir('@xterm/headless') as typeof import('@xterm/headless');
  const t = new Terminal({ cols, rows, scrollback: 50, allowProposedApi: true });
  return {
    escribir: (d) => t.write(d),
    redimensionar: (c, r) => t.resize(c, r),
    lineas: () => {
      const b = t.buffer.active;
      const out: string[] = [];
      for (let y = b.baseY; y < b.baseY + t.rows; y++) out.push(b.getLine(y)?.translateToString(true) ?? '');
      return out;
    },
    cerrar: () => t.dispose(),
  };
}

/** Mata el proceso y todos sus hijos (servidores MCP, shells...). */
export function matarArbol(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* ya no existe */
      }
      return resolve();
    }
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 }, () => resolve());
  });
}

/** Síncrono (vale en process.on('exit')). Varios pids van en una sola llamada a taskkill. */
export function matarArbolSync(pids: number | number[]): void {
  const lista = Array.isArray(pids) ? pids : [pids];
  if (process.platform !== 'win32') {
    for (const pid of lista) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* ya no existe */
      }
    }
    return;
  }
  spawnSync('taskkill', [...lista.flatMap((p) => ['/PID', String(p)]), '/T', '/F'], { windowsHide: true, timeout: 4000 });
}

interface Viva {
  id: string;
  proveedor: ProviderId;
  pty: Pty;
  pantalla: Pantalla;
  cwd: string;
  repo: string | null;
  agente: boolean;
  inicio: number;
  ultimaSalida: number;
  haPintado: boolean;
  estado: TerminalStatus;
  matada: boolean;
  terminada: boolean;
  buscarCodex: ReturnType<typeof setInterval> | null;
  alTerminar: (() => void)[];
}

export interface DependenciasGestor {
  store: TerminalStore;
  raices: readonly string[];
  ejecutables?: Ejecutables;
  env?: NodeJS.ProcessEnv;
  spawn?: Spawner;
  pantalla?: (cols: number, rows: number) => Pantalla;
  matar?: (pid: number) => Promise<void>;
  matarSync?: (pids: number | number[]) => void;
  git?: Git;
  carpetaCodex?: string;
  existe?: (ruta: string) => boolean;
  /** Plugins, skills y MCP instalados (solo nombres) para aplicar el perfil de carga. */
  inventario?: (carpeta: string) => InventarioCarga;
  ahora?: () => number;
  /** Cada cuánto se recalculan estados y mini vistas (ms). 0 = sin temporizador (pruebas). */
  intervalo?: number;
  /** Lista de tareas de la CLI (por defecto, la transcripción de Claude Code; las demás CLIs no tienen). */
  progreso?: (s: TerminalSession) => ProgresoTareas | null;
  /** Puertos que la vista previa nunca enseña (el propio Personal OS). */
  puertosReservados?: readonly number[];
  /** Se llama en cada vuelta con las terminales con tarea que están trabajando. */
  trabajo?: (taskId: string) => void;
}

/** Cada cuánto se relee la lista de tareas de las terminales vivas. */
const PROGRESO_CADA_MS = 3000;

function progresoReal(): (s: TerminalSession) => ProgresoTareas | null {
  const lector = new LectorProgreso();
  return (s) => (s.proveedor === 'claude' && s.cliSessionId ? lector.de(s.cliSessionId) : null);
}

const MAX_ENTRADA = 64 * 1024;
/** Búferes de terminales ya cerradas que se guardan para poder releer su salida. */
const MAX_BUFERES_CERRADAS = 24;
const ESPERA_MUERTE_MS = 3000;
const CODEX_CADA_MS = 3000;
const CODEX_HASTA_MS = 10 * 60_000;

export class TerminalManager {
  private readonly vivas = new Map<string, Viva>();
  private readonly salidas = new Map<string, BufferCircular>();
  private readonly vistas = new Map<string, string[]>();
  /** Webs locales vistas en cada terminal (vista previa); se recuerdan aunque salgan de la pantalla. */
  private readonly servidores = new Map<string, string[]>();
  private readonly avisos = new Map<string, string>();
  private readonly progresos = new Map<string, ProgresoTareas | null>();
  private ultimoProgreso = -Infinity;
  private readonly oyentes = new Set<(ev: TerminalEvent) => void>();
  private readonly d: Required<Omit<DependenciasGestor, 'store' | 'raices'>> & Pick<DependenciasGestor, 'store' | 'raices'>;
  private reloj: ReturnType<typeof setInterval> | null = null;
  private cerrando = false;
  /** Los arranques van en fila: así dos peticiones a la vez no ven el repo libre ni arrancan dos procesos. */
  private filaArranques: Promise<void> = Promise.resolve();
  /** MCP «equipo» (paso 8): da la dirección y una clave nueva a cada terminal que arranca. */
  private credencialEquipo: ((sesionId: string) => { url: string; clave: string } | null) | null = null;

  constructor(dep: DependenciasGestor) {
    this.d = {
      ejecutables: ejecutablesPorDefecto(),
      env: process.env,
      spawn: spawnerReal,
      pantalla: pantallaReal,
      matar: matarArbol,
      matarSync: matarArbolSync,
      git: gitReal,
      carpetaCodex: carpetaCodexPorDefecto(),
      existe: existsSync,
      inventario: (carpeta) => leerInventario(fuentesReales(), carpeta),
      ahora: Date.now,
      trabajo: () => {},
      intervalo: 400,
      progreso: dep.progreso ?? progresoReal(),
      ...dep,
      // Sin dato, se reserva el puerto por defecto del Personal OS (la vista previa nunca lo enseña).
      puertosReservados: dep.puertosReservados ?? [Number(process.env.PORT ?? 4310)],
    };
    // Lo que figuraba vivo de una ejecución anterior ya no tiene proceso: queda «perdida» con Reanudar.
    this.d.store.marcarPerdidas();
  }

  /** Se conecta después de crear el gestor (el coordinador del equipo depende a su vez del gestor). */
  usarEquipo(fn: (sesionId: string) => { url: string; clave: string } | null): void {
    this.credencialEquipo = fn;
  }

  // ---------- suscripciones ----------

  /** Todos los eventos (incluida la salida). */
  on(fn: (ev: TerminalEvent) => void): () => void {
    this.oyentes.add(fn);
    return () => this.oyentes.delete(fn);
  }

  /** Para el flujo SSE de la lista: avisa de todo menos de la salida. */
  subscribe(fn: () => void): () => void {
    return this.on((ev) => {
      if (ev.tipo !== 'salida') fn();
    });
  }

  state(): TerminalesEstado {
    return { sesiones: this.d.store.listar().map((s) => this.resumen(s)) };
  }

  resumen(s: TerminalSession): TerminalResumen {
    const progreso = this.progresoDe(s);
    return {
      ...s,
      vista: this.vistas.get(s.id) ?? [],
      servidores: this.servidores.get(s.id) ?? [],
      viva: this.vivas.has(s.id),
      aviso: this.avisos.get(s.id) ?? null,
      progreso,
      soloFaltaCommit: progreso?.soloFaltaCommit ?? false,
    };
  }

  /** Progreso guardado; la primera vez se lee (las terminales vivas se releen en `revisar`). */
  private progresoDe(s: TerminalSession): ProgresoTareas | null {
    if (!this.progresos.has(s.id)) this.progresos.set(s.id, this.leerProgreso(s));
    return this.progresos.get(s.id) ?? null;
  }

  private leerProgreso(s: TerminalSession): ProgresoTareas | null {
    try {
      return this.d.progreso(s);
    } catch {
      return null;
    }
  }

  /** Relee la lista de tareas de las terminales vivas y avisa si ha cambiado. */
  private revisarProgreso(ahora: number): void {
    if (ahora - this.ultimoProgreso < PROGRESO_CADA_MS) return;
    this.ultimoProgreso = ahora;
    for (const v of this.vivas.values()) {
      const s = this.d.store.obtener(v.id);
      if (!s) continue;
      const nuevo = this.leerProgreso(s);
      const igual = JSON.stringify(this.progresos.get(v.id) ?? null) === JSON.stringify(nuevo);
      this.progresos.set(v.id, nuevo);
      if (!igual) this.emitir({ tipo: 'progreso', sesionId: v.id, progreso: nuevo, soloFaltaCommit: nuevo?.soloFaltaCommit ?? false });
    }
  }

  private emitir(ev: TerminalEvent): void {
    for (const fn of this.oyentes) {
      try {
        fn(ev);
      } catch {
        /* un oyente roto no para a los demás */
      }
    }
  }

  private actualizada(id: string): void {
    const s = this.d.store.obtener(id);
    if (s) this.emitir({ tipo: 'actualizada', sesion: s });
  }

  // ---------- consultas ----------

  /** Últimas líneas con texto de la pantalla (mini vista). */
  vistaDe(id: string): string[] {
    return this.vistas.get(id) ?? [];
  }

  obtener(id: string): TerminalSession {
    const s = this.d.store.obtener(id);
    if (!s) throw new ApiError(404, 'Esa terminal no existe');
    return s;
  }

  leerSalida(id: string, desde = 0): Lectura {
    this.obtener(id);
    return this.salidas.get(id)?.desde(desde) ?? { trozos: [], recortado: false, ultimoSeq: 0 };
  }

  /** Pantalla visible completa de una terminal viva ([] si no lo está). Para mandar un permiso al móvil. */
  pantallaDe(id: string): string[] {
    return this.vivas.get(id)?.pantalla.lineas() ?? [];
  }

  /** Carpeta real donde trabaja (puede ser un worktree); null si no está viva. */
  cwdDe(id: string): string | null {
    return this.vivas.get(id)?.cwd ?? null;
  }

  estaViva(id: string): boolean {
    return this.vivas.has(id);
  }

  // ---------- crear y reanudar ----------

  async crear(p: NuevaTerminal): Promise<TerminalSession> {
    if (this.cerrando) throw new ApiError(503, 'La app se está cerrando');
    const boton = botonPorId(p.botonId);
    if (!boton) throw new ApiError(400, 'Ese botón de terminal no existe');
    const disp = disponibilidad(this.d.ejecutables, this.d.existe).find((x) => x.id === boton.proveedor);
    if (!disp?.disponible) throw new ApiError(503, disp?.mensaje ?? 'Proveedor no disponible');
    if (this.vivas.size >= MAX_SESIONES) throw new ApiError(409, `Ya hay ${MAX_SESIONES} terminales abiertas: termina alguna antes.`);
    const v = validarCarpeta(p.carpeta, this.d.raices);
    if (!v.ok || !v.ruta) throw new ApiError(400, v.errores[0] ?? 'Carpeta no válida');
    if (v.avisos.length && !p.aceptarAvisos) {
      throw new ApiError(409, 'En la carpeta hay archivos que parecen secretos: revísalos y acepta para arrancar.', { avisos: v.avisos });
    }

    if (p.esfuerzo && !esfuerzoValido(boton.proveedor, p.esfuerzo)) throw new ApiError(400, 'Esa terminal no admite elegir ese esfuerzo.');

    // PowerShell no carga nada: no lleva perfil.
    let perfil: PerfilCarga | null = null;
    if (boton.proveedor !== 'powershell') {
      try {
        perfil = normalizarPerfil(p.perfil);
      } catch (e) {
        throw new ApiError(400, (e as Error).message);
      }
    }

    const rol = p.rol || null;
    if (rol && boton.proveedor !== 'claude') throw new ApiError(400, 'Los roles son solo para terminales de Claude.');
    const ficha = rol ? leerRol(v.ruta, rol) : null;
    if (rol && !ficha) throw new ApiError(400, `En esa carpeta no está el rol «${rol}» o la cabecera de su ficha no se entiende.`);
    const rolLimites = ficha && { deSuplentes: ficha.deSuplentes, prohibidas: ficha.prohibidas, permitidas: ficha.permitidas };

    // Claude y OpenCode aceptan el id de la conversación al empezar: así se puede reanudar después.
    const cliSessionId = boton.proveedor === 'claude' ? randomUUID() : boton.proveedor === 'opencode' ? `ses_${randomUUID().replace(/-/g, '')}` : null;
    let sesion: TerminalSession;
    try {
      sesion = this.d.store.crear({ botonId: boton.id, esfuerzo: p.esfuerzo, carpeta: v.ruta, nombre: p.nombre?.trim() ? p.nombre : (rol ?? undefined), modo: p.modo, taskId: p.taskId, rol, rolLimites, perfil, cliSessionId, cols: p.cols, rows: p.rows });
    } catch (e) {
      throw new ApiError(409, (e as Error).message);
    }
    this.emitir({ tipo: 'creada', sesion });
    await this.arrancar(sesion, false);
    return this.obtener(sesion.id);
  }

  async reanudar(id: string): Promise<TerminalSession> {
    if (this.cerrando) throw new ApiError(503, 'La app se está cerrando');
    const s = this.obtener(id);
    if (this.vivas.has(id)) throw new ApiError(409, 'Esa terminal ya está en marcha');
    if (!proveedorPorId(s.proveedor)?.reanudable) throw new ApiError(409, 'PowerShell no guarda conversación: abre una terminal nueva.');
    if (!s.cliSessionId) throw new ApiError(409, 'No se encontró el id de la conversación de esta terminal: abre una nueva.');
    if (this.vivas.size >= MAX_SESIONES) throw new ApiError(409, `Ya hay ${MAX_SESIONES} terminales abiertas: termina alguna antes.`);
    const v = validarCarpeta(s.carpeta, this.d.raices);
    if (!v.ok) throw new ApiError(400, v.errores[0] ?? 'Carpeta no válida');
    this.d.store.estado(id, 'iniciando');
    this.actualizada(id);
    await this.arrancar(this.obtener(id), true);
    return this.obtener(id);
  }

  private async carpetaDeTrabajo(s: TerminalSession, reanudar: boolean): Promise<{ cwd: string; repo: string | null }> {
    const agente = s.proveedor !== 'powershell';
    if (s.worktree) {
      if (!this.d.existe(s.worktree)) throw new Error('El worktree de esta terminal ya no existe.');
      const repoOriginal = await raizRepo(s.carpeta, this.d.git);
      const sub = repoOriginal ? relative(repoOriginal, s.carpeta) : '';
      return { cwd: sub && !sub.startsWith('..') ? join(s.worktree, sub) : s.worktree, repo: s.worktree };
    }
    if (!agente) return { cwd: s.carpeta, repo: null };
    const repo = await raizRepo(s.carpeta, this.d.git);
    const ocupado = repo !== null && [...this.vivas.values()].some((o) => o.id !== s.id && o.agente && mismoRepo(o.repo, repo));
    // Con rol, el equipo comparte carpeta para ver los cambios al momento (decisión de Dani; un solo escritor a la vez).
    if (!ocupado || reanudar || s.rol) return { cwd: s.carpeta, repo };
    // El worktree va junto al repo: solo si el repo es una carpeta de proyecto válida (así no sale de la raíz).
    if (!validarCarpeta(repo, this.d.raices).ok) {
      this.avisos.set(s.id, 'Otra terminal ya escribe en este repositorio, pero está fuera de la carpeta de proyectos: no se crea worktree y las dos trabajan en la misma carpeta.');
      return { cwd: s.carpeta, repo };
    }
    const destino = await crearWorktree(s.carpeta, repo!, s.id, this.d.git);
    if (destino.aviso) this.avisos.set(s.id, destino.aviso);
    if (destino.worktree) this.d.store.ponerWorktree(s.id, destino.worktree);
    return { cwd: destino.cwd, repo: destino.worktree ?? repo };
  }

  /** La ficha se lee cada vez, pero con los bloqueos de cuando nació la terminal como mínimo. */
  private fichaDeRol(id: string, carpeta: string, rol: string): FichaRol {
    const ficha = leerRol(carpeta, rol);
    const antes = this.d.store.limitesDeRol(id);
    // Sin ficha válida, o con otra de distinta carpeta, no se arranca.
    if (!ficha || (antes && antes.deSuplentes !== ficha.deSuplentes)) throw new Error(`No se encuentra la ficha del rol «${rol}» en la carpeta.`);
    if (!antes) return ficha;
    const permitidas =
      antes.permitidas && ficha.permitidas ? antes.permitidas.filter((h) => ficha.permitidas!.includes(h)) : (antes.permitidas ?? ficha.permitidas);
    return { ...ficha, prohibidas: [...new Set([...antes.prohibidas, ...ficha.prohibidas])], permitidas };
  }

  private arrancar(s: TerminalSession, reanudar: boolean): Promise<void> {
    const turno = this.filaArranques.then(() => this.arrancarYa(s.id, reanudar));
    this.filaArranques = turno.catch(() => undefined);
    return turno;
  }

  private async arrancarYa(id: string, reanudar: boolean): Promise<void> {
    // Se vuelve a mirar al llegar el turno: pudo terminarse, cerrarse la app o arrancarse ya.
    const s = this.d.store.obtener(id);
    if (!s || s.estado !== 'iniciando' || this.vivas.has(id) || this.cerrando) return;
    const buffer = this.salidas.get(s.id) ?? new BufferCircular();
    this.salidas.delete(s.id);
    this.salidas.set(s.id, buffer);
    let viva: Viva;
    try {
      const { cwd, repo } = await this.carpetaDeTrabajo(s, reanudar);
      // Con el cwd real (puede ser el worktree): ahí es donde la CLI busca los MCP del proyecto.
      const inventario = s.perfil ? this.d.inventario(cwd) : undefined;
      const equipo = s.proveedor !== 'powershell' ? (this.credencialEquipo?.(s.id) ?? undefined) : undefined;
      const rol = s.rol ? this.fichaDeRol(s.id, s.carpeta, s.rol) : undefined;
      const arranque = construirArranque(s.botonId, this.d.ejecutables, this.d.env, { sesionCliId: s.cliSessionId ?? undefined, reanudar, esfuerzo: s.esfuerzo, perfil: s.perfil, inventario, equipo, rol });
      // Mientras se preparaba el worktree pudo pulsarse «Terminar» o cerrarse la app.
      if (this.cerrando || this.d.store.obtener(s.id)?.estado !== 'iniciando') return;
      const pty = this.d.spawn(arranque.archivo, arranque.args, { cwd, env: arranque.env, cols: s.cols, rows: s.rows });
      const ahora = this.d.ahora();
      viva = {
        id: s.id,
        proveedor: s.proveedor,
        pty,
        pantalla: this.d.pantalla(s.cols, s.rows),
        cwd,
        repo,
        agente: s.proveedor !== 'powershell',
        inicio: ahora,
        ultimaSalida: ahora,
        haPintado: false,
        estado: 'iniciando',
        matada: false,
        terminada: false,
        buscarCodex: null,
        alTerminar: [],
      };
    } catch (e) {
      const msg = (e as Error).message || 'error desconocido';
      this.salidaInterna(s.id, `\r\n[No se pudo arrancar la terminal: ${msg}]\r\n`);
      this.d.store.estado(s.id, 'fallida');
      this.emitir({ tipo: 'estado', sesionId: s.id, estado: 'fallida', exitCode: null });
      return;
    }

    this.vivas.set(s.id, viva);
    viva.pty.onData((datos) => this.alPintar(viva, datos));
    viva.pty.onExit(({ exitCode }) => this.alSalir(viva, exitCode));
    if (s.proveedor === 'codex' && !s.cliSessionId) this.buscarIdCodex(viva);
    this.arrancarReloj();
  }

  private salidaInterna(id: string, texto: string): void {
    const b = this.salidas.get(id) ?? new BufferCircular();
    this.salidas.set(id, b);
    const seq = b.añadir(texto);
    this.emitir({ tipo: 'salida', sesionId: id, seq, datos: texto });
  }

  private alPintar(v: Viva, datos: string): void {
    if (v.terminada) return;
    const seq = this.salidas.get(v.id)!.añadir(datos);
    v.pantalla.escribir(datos);
    v.ultimaSalida = this.d.ahora();
    v.haPintado = true;
    this.emitir({ tipo: 'salida', sesionId: v.id, seq, datos });
  }

  private alSalir(v: Viva, exitCode: number): void {
    if (v.terminada) return;
    v.terminada = true;
    if (v.buscarCodex) clearInterval(v.buscarCodex);
    if (this.vivas.get(v.id) === v) this.vivas.delete(v.id);
    this.vistas.set(v.id, vistaCorta(v.pantalla.lineas()));
    v.pantalla.cerrar();
    if (!this.cerrando) {
      const estado: TerminalStatus = v.matada ? 'detenida' : exitCode === 0 ? 'completada' : 'fallida';
      this.d.store.estado(v.id, estado, exitCode);
      this.emitir({ tipo: 'estado', sesionId: v.id, estado, exitCode });
    }
    this.recortarBuferes();
    if (this.vivas.size === 0) this.pararReloj();
    for (const fn of v.alTerminar.splice(0)) fn();
  }

  private recortarBuferes(): void {
    for (const id of this.salidas.keys()) {
      if (this.salidas.size - this.vivas.size <= MAX_BUFERES_CERRADAS) return;
      if (!this.vivas.has(id)) this.salidas.delete(id);
    }
  }

  private buscarIdCodex(v: Viva): void {
    v.buscarCodex = setInterval(() => {
      if (this.d.ahora() - v.inicio > CODEX_HASTA_MS) {
        clearInterval(v.buscarCodex!);
        v.buscarCodex = null;
        return;
      }
      const reclamados = new Set(this.d.store.listar().filter((s) => s.proveedor === 'codex' && s.cliSessionId).map((s) => s.cliSessionId!.toLowerCase()));
      const id = buscarSesionCodex(this.d.carpetaCodex, v.cwd, v.inicio, reclamados);
      if (id) {
        clearInterval(v.buscarCodex!);
        v.buscarCodex = null;
        this.d.store.ponerCliSessionId(v.id, id);
        this.actualizada(v.id);
      }
    }, CODEX_CADA_MS);
    v.buscarCodex.unref?.();
  }

  // ---------- estados y mini vista ----------

  /** Recalcula estado y mini vista de cada terminal viva (lo llama el reloj; público para las pruebas). */
  revisar(): void {
    const ahora = this.d.ahora();
    this.revisarProgreso(ahora);
    for (const v of this.vivas.values()) {
      const lineas = v.pantalla.lineas();
      const vista = vistaCorta(lineas);
      const antes = this.vistas.get(v.id);
      if (!antes || antes.join('\n') !== vista.join('\n')) {
        this.vistas.set(v.id, vista);
        this.emitir({ tipo: 'vista', sesionId: v.id, lineas: vista });
      }
      const urlsAntes = this.servidores.get(v.id) ?? [];
      const urls = acumularServidores(urlsAntes, detectarServidores(lineas, this.d.puertosReservados));
      if (urls !== urlsAntes) {
        this.servidores.set(v.id, urls);
        this.emitir({ tipo: 'servidores', sesionId: v.id, urls });
      }
      if (!v.haPintado) continue; // sigue «iniciando» hasta que pinta algo
      const estado = detectarEstado(v.proveedor, lineas, ahora - v.ultimaSalida);
      if (estado !== v.estado) {
        v.estado = estado;
        this.d.store.estado(v.id, estado);
        this.emitir({ tipo: 'estado', sesionId: v.id, estado });
      }
      if (estado === 'activa') {
        const taskId = this.d.store.obtener(v.id)?.taskId;
        if (taskId) this.d.trabajo(taskId);
      }
    }
  }

  private arrancarReloj(): void {
    if (this.reloj || this.d.intervalo <= 0) return;
    this.reloj = setInterval(() => this.revisar(), this.d.intervalo);
    this.reloj.unref?.();
  }

  private pararReloj(): void {
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
  }

  // ---------- acciones ----------

  private viva(id: string): Viva {
    this.obtener(id);
    const v = this.vivas.get(id);
    if (!v) throw new ApiError(409, 'Esa terminal no está en marcha');
    return v;
  }

  escribir(id: string, datos: string): void {
    if (datos.length > MAX_ENTRADA) throw new ApiError(400, 'Demasiado texto de una vez');
    this.viva(id).pty.write(datos);
  }

  redimensionar(id: string, cols: number, rows: number): TerminalSession {
    const s = this.d.store.medidas(id, cols, rows);
    if (!s) throw new ApiError(404, 'Esa terminal no existe');
    const v = this.vivas.get(id);
    if (v) {
      v.pty.resize(s.cols, s.rows);
      v.pantalla.redimensionar(s.cols, s.rows);
    }
    return s;
  }

  renombrar(id: string, nombre: unknown): TerminalSession {
    const s = this.d.store.renombrar(id, nombre);
    if (!s) throw new ApiError(404, 'Esa terminal no existe');
    this.emitir({ tipo: 'actualizada', sesion: s });
    return s;
  }

  /** Vincula una tarea del dashboard a la terminal (null la quita). La ruta comprueba que la tarea existe. */
  vincularTarea(id: string, taskId: string | null): TerminalSession {
    const s = this.d.store.ponerTarea(id, taskId);
    if (!s) throw new ApiError(404, 'Esa terminal no existe');
    this.emitir({ tipo: 'actualizada', sesion: s });
    return s;
  }

  /** Ctrl+C: interrumpe lo que esté haciendo la CLI, pero la terminal sigue abierta. */
  detener(id: string): void {
    this.viva(id).pty.write('\x03');
  }

  /** Mata el proceso y todo su árbol. Espera a que salga (máx. 3 s; si no, se da por cerrado). */
  async terminar(id: string): Promise<TerminalSession> {
    const s = this.obtener(id);
    const v = this.vivas.get(id);
    if (!v) {
      if (s.estado === 'iniciando' || s.estado === 'activa' || s.estado === 'esperando' || s.estado === 'permiso') {
        this.d.store.estado(id, 'detenida');
        this.emitir({ tipo: 'estado', sesionId: id, estado: 'detenida', exitCode: null });
      }
      return this.obtener(id);
    }
    v.matada = true;
    const salido = new Promise<void>((r) => v.alTerminar.push(r));
    const esperar = async (ms: number) => {
      let t: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([salido, new Promise<void>((r) => (t = setTimeout(r, ms)))]);
      clearTimeout(t);
    };
    // Primero el árbol entero con taskkill. El kill() de node-pty va después y solo si hace falta:
    // con el proceso ya muerto, su ayudante de Windows falla con «AttachConsole failed».
    await this.d.matar(v.pty.pid);
    await esperar(ESPERA_MUERTE_MS / 2);
    if (!v.terminada) {
      try {
        v.pty.kill();
      } catch {
        /* ya cerrado */
      }
      await esperar(ESPERA_MUERTE_MS / 2);
    }
    if (!v.terminada) {
      // No salió a tiempo: último intento síncrono antes de darla por cerrada.
      try {
        this.d.matarSync(v.pty.pid);
      } catch {
        /* nada más que hacer */
      }
      this.alSalir(v, -1);
    }
    return this.obtener(id);
  }

  /** Borra una terminal cerrada de la lista (y su salida en memoria). */
  borrar(id: string): void {
    this.obtener(id);
    if (this.vivas.has(id)) throw new ApiError(409, 'Termina la terminal antes de quitarla de la lista');
    this.d.store.borrar(id);
    this.salidas.delete(id);
    this.vistas.delete(id);
    this.servidores.delete(id);
    this.progresos.delete(id);
    this.avisos.delete(id);
    this.emitir({ tipo: 'cerrada', sesionId: id });
  }

  /** Al cerrar la app: mata todos los árboles de procesos (síncrono, vale en process.on('exit')). */
  cerrarTodo(): void {
    this.cerrando = true;
    this.pararReloj();
    const vivas = [...this.vivas.values()];
    // Una sola llamada para todos los árboles: al cerrar la consola Windows da ~5 s antes de matar Node.
    try {
      if (vivas.length) this.d.matarSync(vivas.map((v) => v.pty.pid));
    } catch {
      /* seguimos marcándolas */
    }
    for (const v of vivas) {
      v.matada = true;
      // Quedan «perdidas»: al volver a abrir la app aparecen con el botón Reanudar.
      this.d.store.estado(v.id, 'perdida');
      this.alSalir(v, -1);
    }
  }
}
