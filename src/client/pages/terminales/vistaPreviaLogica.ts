// Vista previa de Terminales: lógica pura (dispositivos, escala, webs) y el puente con Electron
// para la ventana flotante (moverla de pantalla, siempre encima). En el navegador, la ventana es un popup.

import { esDireccionLocal } from '@shared/servidores';

export type DispositivoId = 'escritorio' | 'tablet' | 'movil';

/** Tamaño CSS de cada marco (lo que «ve» la web), en el orden en que se pintan. */
export const DISPOSITIVOS: Record<DispositivoId, { nombre: string; ancho: number; alto: number }> = {
  escritorio: { nombre: 'Escritorio', ancho: 1280, alto: 800 },
  tablet: { nombre: 'Tablet', ancho: 820, alto: 1180 },
  movil: { nombre: 'Móvil', ancho: 390, alto: 844 },
};
export const ORDEN_DISPOSITIVOS: readonly DispositivoId[] = ['escritorio', 'tablet', 'movil'];
export const CLAVE_DISPOSITIVOS = 'tm-vista-dispositivos';
export const CLAVE_URL = 'tm-vista-url';
export const HUECO_PX = 16;

/** Escala común (≤ 1) para que todos los marcos quepan uno al lado del otro en el hueco disponible. */
export function escalaDispositivos(ids: readonly DispositivoId[], anchoPx: number, altoPx: number, hueco = HUECO_PX): number {
  if (ids.length === 0) return 1;
  const ancho = ids.reduce((t, id) => t + DISPOSITIVOS[id].ancho, 0);
  const alto = Math.max(...ids.map((id) => DISPOSITIVOS[id].alto));
  const libre = Math.max(0, anchoPx - hueco * (ids.length - 1));
  const e = Math.min(1, libre / ancho, Math.max(0, altoPx) / alto);
  return Math.max(0.05, e);
}

/** Dispositivos guardados: solo conocidos, sin repetir, en orden fijo; si no hay ninguno, escritorio. */
export function leerDispositivos(texto: string | null): DispositivoId[] {
  let crudo: unknown;
  try {
    crudo = JSON.parse(texto ?? '[]');
  } catch {
    crudo = [];
  }
  const lista = Array.isArray(crudo) ? crudo : [];
  const ids = ORDEN_DISPOSITIVOS.filter((id) => lista.includes(id));
  return ids.length ? ids : ['escritorio'];
}

/** Webs de todas las terminales, sin repetir; las de la terminal seleccionada van primero. */
export function servidoresDe(sesiones: readonly { id: string; servidores: readonly string[] }[], primeraId: string | null): string[] {
  const orden = [...sesiones].sort((a, b) => Number(b.id === primeraId) - Number(a.id === primeraId));
  const urls: string[] = [];
  for (const s of orden) for (const u of s.servidores ?? []) if (!urls.includes(u)) urls.push(u);
  return urls;
}

/** Ruta de la ventana flotante (la misma vista a pantalla completa). */
export function rutaVentana(url: string): string {
  return `/terminales/vista?url=${encodeURIComponent(url)}`;
}

/** Puerto de la propia página (el del Personal OS o el de Vite); '' fuera del navegador. */
const puertoPropio = (): string => (typeof window === 'undefined' ? '' : window.location.port || (window.location.protocol === 'https:' ? '443' : '80'));

/**
 * true si la web se puede incrustar: local y nunca del puerto de la propia página. Con `allow-scripts` y
 * `allow-same-origin`, una página del mismo origen podría quitarse el `sandbox` y tocar la app.
 */
export function webPermitida(url: string | null | undefined, puerto: string = puertoPropio()): url is string {
  if (!url) return false;
  const reservados = Number.isInteger(Number(puerto)) && Number(puerto) > 0 ? [Number(puerto)] : [];
  return esDireccionLocal(url, reservados);
}

/** La web que pide la ruta de la ventana, solo si se puede incrustar. */
export function urlDeRuta(search: string, puerto: string = puertoPropio()): string | null {
  const url = new URLSearchParams(search).get('url');
  return webPermitida(url, puerto) ? url : null;
}

// ---------- Electron ----------

export interface PantallaInfo {
  id: number;
  nombre: string;
  actual: boolean;
}
interface ShellVista {
  openPreview?: (url: string) => Promise<boolean>;
  previewDisplays?: () => Promise<PantallaInfo[]>;
  movePreview?: (displayId: number) => Promise<boolean>;
  previewOnTop?: (activo: boolean) => Promise<boolean>;
  previewState?: () => Promise<{ onTop: boolean }>;
  closePreview?: () => Promise<void>;
}
export const shellVista = (): ShellVista | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { atlasShell?: ShellVista }).atlasShell;

/** true dentro de la app de escritorio (puede elegir pantalla y «siempre encima»). */
export const enEscritorio = (): boolean => typeof shellVista()?.openPreview === 'function';

/** «Sacar a ventana»: en Electron, ventana propia; en el navegador, un popup con la misma vista. */
export function sacarAVentana(url: string): void {
  const s = shellVista();
  if (s?.openPreview) {
    void s.openPreview(url);
    return;
  }
  window.open(rutaVentana(url), 'tm-vista-previa', 'popup,width=1100,height=760');
}
