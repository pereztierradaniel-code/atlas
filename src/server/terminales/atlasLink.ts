// Fase 7, paso 7: lo que Atlas puede hacer con la app de terminales.
// - terminales: leer el estado (sin rutas completas ni salida entera: solo las 3-4 líneas de la mini vista).
// - encargar_terminal: crear una terminal o escribirle. Siempre pasa por la tarjeta de permiso de Atlas
//   (permissions.ts), y aquí además: solo botones de la lista cerrada, carpetas validadas por el gestor,
//   texto sin caracteres de control (nada de Ctrl+C ni secuencias de escape) y nunca contesta por Dani
//   a una terminal que está pidiendo permiso.

import { readdirSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { ESTADOS_FINALES, QUICK_BUTTONS, botonPorId, type TerminalResumen, type TerminalSession } from '@shared/terminales';
import type { TerminalManager } from './gestor';

export const MAX_TEXTO_ATLAS = 4000;
/** Lo que espera Atlas a que una terminal recién creada esté lista para escribirle. */
const ESPERA_LISTA_MS = 40_000;

/** Lo que el motor de Atlas necesita (así el motor no depende del gestor). */
export interface TerminalesLink {
  resumen(): string;
  encargar(p: EncargoTerminal): Promise<string>;
}

export interface EncargoTerminal {
  accion: 'crear' | 'escribir';
  terminal?: string;
  boton?: string;
  carpeta?: string;
  nombre?: string;
  tarea?: string;
  texto?: string;
}

/** Texto seguro para teclear: una sola línea y sin caracteres de control. */
export function limpiarTexto(texto: string): string {
  return texto
    .replace(/\r\n|\r|\n|\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .slice(0, MAX_TEXTO_ATLAS)
    .trim();
}

/** Busca una terminal por id o por nombre (exacto sin mayúsculas, o el único que empieza así). */
export function buscarTerminal<T extends Pick<TerminalSession, 'id' | 'nombre'>>(sesiones: readonly T[], q: string): T | { error: string } {
  const t = q.trim().toLowerCase();
  if (!t) return { error: 'Di qué terminal.' };
  const porId = sesiones.find((s) => s.id === q.trim());
  if (porId) return porId;
  const exactas = sesiones.filter((s) => s.nombre.toLowerCase() === t);
  if (exactas.length === 1) return exactas[0]!;
  const empiezan = exactas.length ? exactas : sesiones.filter((s) => s.nombre.toLowerCase().startsWith(t));
  if (empiezan.length === 1) return empiezan[0]!;
  if (empiezan.length > 1) return { error: `Hay varias terminales que se llaman así: ${empiezan.map((s) => s.nombre).join(', ')}.` };
  return { error: `No hay ninguna terminal «${q.trim()}».` };
}

/** Resumen corto para la herramienta `terminales`. */
export function resumenTerminales(sesiones: readonly TerminalResumen[], carpetas: readonly string[], tituloTarea: (id: string) => string | null): string {
  return JSON.stringify({
    terminales: sesiones.map((s) => ({
      id: s.id,
      nombre: s.nombre,
      proveedor: s.proveedor,
      modelo: s.modelo,
      estado: s.estado,
      viva: s.viva,
      proyecto: basename(s.carpeta),
      tarea: s.taskId ? (tituloTarea(s.taskId) ?? 'tarea borrada') : null,
      ultimasLineas: s.vista.slice(-4).map((l) => l.slice(0, 160)),
    })),
    botones: QUICK_BUTTONS.map((b) => ({ id: b.id, nombre: b.etiqueta, uso: b.uso, aptoPrivado: b.aptoPrivado })),
    carpetas,
  });
}

/** Carpeta para el gestor: un nombre de proyecto se busca dentro de las raíces; una ruta se deja tal cual (el gestor la valida). */
export function resolverCarpeta(q: string, raices: readonly string[], carpetas: readonly string[]): string {
  const t = q.trim();
  if (isAbsolute(t)) return t;
  const nombre = carpetas.find((c) => c.toLowerCase() === t.toLowerCase()) ?? t;
  return join(raices[0] ?? '', nombre);
}

export interface DependenciasLink {
  gestor: TerminalManager;
  raices: readonly string[];
  tituloTarea: (id: string) => string | null;
  tareaExiste: (id: string) => boolean;
  listarCarpetas?: () => string[];
  esperar?: (ms: number) => Promise<void>;
  esperaListaMs?: number;
}

function carpetasReales(raices: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of raices) {
    try {
      for (const d of readdirSync(r, { withFileTypes: true })) if (d.isDirectory() && !d.name.startsWith('.')) out.push(d.name);
    } catch {
      /* raíz que no existe */
    }
  }
  return out.sort((a, b) => a.localeCompare(b, 'es')).slice(0, 100);
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function crearTerminalesLink(d: DependenciasLink): TerminalesLink {
  const esperar = d.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const listar = d.listarCarpetas ?? (() => carpetasReales(d.raices));
  const espera = d.esperaListaMs ?? ESPERA_LISTA_MS;

  /** Se puede teclear: sigue viva y no está pidiendo permiso (un Enter ahí aceptaría la opción por defecto). */
  const libre = (id: string) => d.gestor.estaViva(id) && d.gestor.obtener(id).estado !== 'permiso';

  /**
   * Teclea el texto y, aparte, Enter (si van juntos algunas CLI lo toman como texto pegado).
   * El estado se vuelve a mirar justo antes de cada pulsación. Devuelve false si se paró.
   */
  async function teclear(id: string, texto: string): Promise<boolean> {
    if (!libre(id)) return false;
    d.gestor.escribir(id, texto);
    await esperar(200);
    if (!libre(id)) return false;
    d.gestor.escribir(id, '\r');
    return true;
  }
  const parado = (nombre: string) => `${nombre} ha empezado a pedir permiso (o se ha parado) mientras escribía: no he pulsado Enter. Dani lo ve en la app.`;

  /** Espera a que una terminal nueva esté esperando entrada. Devuelve el estado con el que se queda. */
  async function esperarLista(id: string, powershell: boolean): Promise<TerminalSession['estado']> {
    const hasta = Date.now() + espera;
    let estado = d.gestor.obtener(id).estado;
    while (Date.now() < hasta) {
      estado = d.gestor.obtener(id).estado;
      if (estado === 'esperando' || ESTADOS_FINALES.includes(estado) || estado === 'permiso') return estado;
      // El detector de PowerShell a veces la deja en «activa» aunque esté parada: basta con que haya pintado.
      if (powershell && estado !== 'iniciando') {
        await esperar(800);
        return 'esperando';
      }
      await esperar(500);
    }
    return estado;
  }

  return {
    resumen: () => resumenTerminales(d.gestor.state().sesiones, listar(), d.tituloTarea),

    async encargar(p) {
      const texto = p.texto ? limpiarTexto(p.texto) : '';
      try {
        if (p.accion === 'escribir') {
          if (!texto) return 'No hay nada que escribir.';
          const s = buscarTerminal(d.gestor.state().sesiones, p.terminal ?? '');
          if ('error' in s) return s.error;
          if (!d.gestor.estaViva(s.id)) return `La terminal ${s.nombre} no está en marcha (${s.estado}). Dani puede reanudarla desde la app.`;
          if (s.estado === 'permiso') return `La terminal ${s.nombre} está pidiendo permiso: eso lo contesta Dani en la app, no yo.`;
          if (!(await teclear(s.id, texto))) return parado(s.nombre);
          return `Escrito en ${s.nombre}. Te aviso cuando termine o pida permiso.`;
        }

        const boton = botonPorId(p.boton ?? '');
        if (!boton) return `Ese botón no existe. Botones: ${QUICK_BUTTONS.map((b) => b.id).join(', ')}.`;
        if (!p.carpeta) return 'Falta la carpeta del proyecto.';
        if (p.tarea && !d.tareaExiste(p.tarea)) return 'Esa tarea del dashboard no existe.';
        // aceptarAvisos nunca: si la carpeta tiene archivos que parecen secretos, lo decide Dani en la app.
        const s = await d.gestor.crear({ botonId: boton.id, carpeta: resolverCarpeta(p.carpeta, d.raices, listar()), nombre: p.nombre, taskId: p.tarea ?? null });
        if (!texto) return `Terminal ${s.nombre} (${boton.etiqueta}) creada. Dani la ve en la app de terminales.`;
        const estado = await esperarLista(s.id, boton.proveedor === 'powershell');
        if (estado === 'permiso') return `Terminal ${s.nombre} creada, pero al arrancar pide permiso: Dani tiene que contestarlo en la app antes de que le escriba.`;
        if (estado !== 'esperando') return `Terminal ${s.nombre} creada, pero no se ha quedado lista (${estado}); no le he escrito nada.`;
        if (!(await teclear(s.id, texto))) return parado(s.nombre);
        return `Terminal ${s.nombre} (${boton.etiqueta}) creada y con el encargo escrito. Te aviso cuando termine o pida permiso.`;
      } catch (e) {
        return `No se pudo: ${mensaje(e)}`;
      }
    },
  };
}
