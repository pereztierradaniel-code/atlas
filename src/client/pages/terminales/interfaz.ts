// Lógica pura de la pantalla de terminales (sin React): pila del panel derecho, proyectos, filtros,
// avisos discretos y el agrupador de teclas. Se prueba en tests/terminales-interfaz.test.ts.

import type { ProviderId, TerminalResumen, TerminalStatus } from '@shared/terminales';

/** Terminales abiertas en el panel derecho (apiladas si caben con un alto útil; si no, en pestañas). */
export const MAX_PANEL = 4;

/**
 * Alto mínimo útil de una terminal del panel (cabecera + ~16 filas): así se ve la caja de escritura de
 * Claude Code y algo de salida por encima. Por debajo, el panel pasa a pestañas.
 */
export const ALTO_MIN_PANE_PX = 300;
/** Ancho mínimo útil cuando el panel va en fila (pantallas estrechas). */
export const ANCHO_MIN_PANE_PX = 380;
/** Separación entre terminales apiladas (0.5rem). */
export const HUECO_PANE_PX = 8;

export type ModoPanel = 'pila' | 'pestanas';

/** Apiladas si a cada una le toca el mínimo útil; si no, pestañas (una visible a todo el alto). */
export function modoPanel(n: number, espacioPx: number, minPx = ALTO_MIN_PANE_PX, hueco = HUECO_PANE_PX): ModoPanel {
  if (n <= 1) return 'pila';
  return n * minPx + (n - 1) * hueco <= espacioPx ? 'pila' : 'pestanas';
}

export interface Panel {
  pila: string[];
  seleccionada: string | null;
}

/**
 * Abre una terminal en el panel. Si ya está, solo se selecciona; si hay sitio, se añade abajo;
 * si el panel está lleno, sustituye a la seleccionada en su mismo sitio.
 */
export function abrirEnPanel(p: Panel, id: string, max = MAX_PANEL): Panel {
  if (p.pila.includes(id)) return { pila: p.pila, seleccionada: id };
  if (p.pila.length < max) return { pila: [...p.pila, id], seleccionada: id };
  const i = p.seleccionada ? p.pila.indexOf(p.seleccionada) : -1;
  const pos = i >= 0 ? i : 0;
  const pila = p.pila.slice(0, max);
  pila[pos] = id;
  return { pila, seleccionada: id };
}

/** Quita una terminal del panel (solo se oculta: el proceso sigue en marcha). */
export function quitarDelPanel(p: Panel, id: string): Panel {
  const i = p.pila.indexOf(id);
  if (i < 0) return p;
  const pila = p.pila.filter((x) => x !== id);
  if (p.seleccionada !== id) return { pila, seleccionada: p.seleccionada };
  return { pila, seleccionada: pila[Math.min(i, pila.length - 1)] ?? null };
}

/** Deja en el panel solo las terminales que siguen en la lista (p. ej. tras borrar una). */
export function limpiarPanel(p: Panel, existentes: ReadonlySet<string>): Panel {
  let r = p;
  for (const id of p.pila) if (!existentes.has(id)) r = quitarDelPanel(r, id);
  return r;
}

/** Nombre del proyecto = última carpeta de la ruta. */
export function nombreProyecto(ruta: string): string {
  const partes = ruta.split(/[\\/]+/).filter(Boolean);
  return partes[partes.length - 1] ?? ruta;
}

export interface Proyecto {
  nombre: string;
  ruta: string;
  total: number;
  vivas: number;
}

export function agruparProyectos(sesiones: readonly TerminalResumen[]): Proyecto[] {
  const m = new Map<string, Proyecto>();
  for (const s of sesiones) {
    const p = m.get(s.carpeta) ?? { nombre: nombreProyecto(s.carpeta), ruta: s.carpeta, total: 0, vivas: 0 };
    p.total++;
    if (s.viva) p.vivas++;
    m.set(s.carpeta, p);
  }
  return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

export interface Filtros {
  /** Carpeta del proyecto, o null = todos. */
  proyecto: string | null;
  /** Vacío = todos. */
  estados: TerminalStatus[];
  proveedores: ProviderId[];
}

export const FILTROS_VACIOS: Filtros = { proyecto: null, estados: [], proveedores: [] };

export function filtrarSesiones(sesiones: readonly TerminalResumen[], f: Filtros): TerminalResumen[] {
  return sesiones.filter(
    (s) =>
      (f.proyecto === null || s.carpeta === f.proyecto) &&
      (f.estados.length === 0 || f.estados.includes(s.estado)) &&
      (f.proveedores.length === 0 || f.proveedores.includes(s.proveedor)),
  );
}

/** Añade o quita un valor de una lista de filtros. */
export function alternar<T>(lista: readonly T[], v: T): T[] {
  return lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v];
}

export interface AvisoTerminal {
  sesion: TerminalResumen;
  tipo: 'permiso' | 'error' | 'aviso';
  texto: string;
}

/** Avisos discretos de la barra lateral: piden permiso, han fallado o el servidor dejó un aviso. */
export function avisosDe(sesiones: readonly TerminalResumen[]): AvisoTerminal[] {
  const out: AvisoTerminal[] = [];
  for (const s of sesiones) {
    if (s.estado === 'permiso') out.push({ sesion: s, tipo: 'permiso', texto: 'Pide permiso o una confirmación' });
    else if (s.estado === 'fallida') out.push({ sesion: s, tipo: 'error', texto: `Ha fallado${s.exitCode !== null ? ` (código ${s.exitCode})` : ''}` });
    else if (s.aviso) out.push({ sesion: s, tipo: 'aviso', texto: s.aviso });
  }
  return out;
}

export const TEXTO_ESTADO: Record<TerminalStatus, string> = {
  iniciando: 'Iniciando',
  activa: 'Trabajando',
  esperando: 'Esperando',
  permiso: 'Pide permiso',
  completada: 'Completada',
  detenida: 'Detenida',
  fallida: 'Fallida',
  perdida: 'Perdida',
};

/** Orden de los estados en los filtros (primero lo que pide atención). */
export const ESTADOS_FILTRO: readonly TerminalStatus[] = ['permiso', 'esperando', 'activa', 'iniciando', 'fallida', 'perdida', 'detenida', 'completada'];

/** Tope de cada envío de teclas (el servidor acepta 64 KB por POST). */
export const MAX_ENVIO = 64 * 1024;

/**
 * Agrupa las teclas que llegan en `ms` milisegundos en un solo envío (decisión del paso 1: ~10 ms),
 * así un pegado largo o una ráfaga de teclas no hace cientos de peticiones.
 */
export function crearAgrupador(enviar: (datos: string) => void, ms = 10) {
  let pendiente = '';
  let reloj: ReturnType<typeof setTimeout> | null = null;
  const vaciar = () => {
    if (reloj) clearTimeout(reloj);
    reloj = null;
    while (pendiente) {
      let corte = Math.min(MAX_ENVIO, pendiente.length);
      // No partir un emoji (par sustituto UTF-16) entre dos envíos.
      const ultimo = pendiente.charCodeAt(corte - 1);
      if (corte < pendiente.length && ultimo >= 0xd800 && ultimo <= 0xdbff) corte--;
      const trozo = pendiente.slice(0, corte);
      pendiente = pendiente.slice(corte);
      enviar(trozo);
    }
  };
  return {
    poner(datos: string) {
      pendiente += datos;
      if (!reloj) reloj = setTimeout(vaciar, ms);
    },
    vaciar,
  };
}
