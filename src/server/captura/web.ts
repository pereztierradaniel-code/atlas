// Capturas de las webs que Dani tiene en marcha en su PC (para verlas desde el móvil por Telegram).
// - Solo direcciones locales (localhost, 127.0.0.1, [::1]): nunca se abre una web de fuera.
// - Se usa Edge (o Chrome) sin ventana con --screenshot: no hace falta instalar nada.
// - Cada captura usa un perfil temporal vacío (sin sesiones ni cookies de Dani) que se borra al acabar.

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOSTS_LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);
const URL_EN_TEXTO = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{2,5}(?:\/[^\s'"<>`)\]]*)?/gi;
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** true si la dirección es http(s) y de este PC. */
export function esUrlLocal(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') && HOSTS_LOCALES.has(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** La última dirección local que aparece en la salida de una terminal (p. ej. «Local: http://localhost:5173/»). */
export function urlEnSalida(texto: string): string | null {
  const limpio = texto.replace(ANSI, '');
  const todas = limpio.match(URL_EN_TEXTO) ?? [];
  for (let i = todas.length - 1; i >= 0; i--) {
    const u = todas[i]!.replace(/[.,;:]+$/, '');
    if (esUrlLocal(u)) return u;
  }
  return null;
}

/** El puerto del primer servidor de .claude/launch.json de la carpeta, como dirección local. */
export function urlDeLaunchJson(carpeta: string): string | null {
  const f = join(carpeta, '.claude', 'launch.json');
  if (!existsSync(f)) return null;
  try {
    const j = JSON.parse(readFileSync(f, 'utf8')) as { configurations?: { port?: unknown; url?: unknown }[] };
    for (const c of j.configurations ?? []) {
      if (typeof c.url === 'string' && esUrlLocal(c.url)) return c.url;
      const p = Number(c.port);
      if (Number.isInteger(p) && p > 0 && p < 65536) return `http://localhost:${p}/`;
    }
  } catch {
    /* launch.json roto: sin dirección */
  }
  return null;
}

export interface Tamano {
  nombre: string;
  ancho: number;
  alto: number;
  agente?: string;
}

export const TAMANOS: Tamano[] = [
  { nombre: 'ordenador', ancho: 1366, alto: 900 },
  // Edge sin ventana no baja de ~500 px de ancho (la página ve ~496): sigue siendo la vista de móvil
  // en casi todas las webs (sus cortes suelen estar en 640-768 px).
  {
    nombre: 'móvil',
    ancho: 500,
    alto: 1000,
    agente: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  },
];

const NAVEGADORES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

export function navegadorPorDefecto(): string | null {
  return NAVEGADORES.find((p) => existsSync(p)) ?? null;
}

export type Ejecutar = (archivo: string, args: string[], timeoutMs: number) => Promise<void>;

const ejecutarPorDefecto: Ejecutar = (archivo, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(archivo, args, { timeout: timeoutMs, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });

export interface OpcionesCaptura {
  navegador?: string | null;
  ejecutar?: Ejecutar;
  timeoutMs?: number;
  /** Milisegundos que se deja a la página cargar y pintar (JS incluido). */
  esperaMs?: number;
}

/** Saca una foto PNG de una web local a un tamaño. Lanza si la dirección no es local o el navegador falla. */
export async function capturarWeb(url: string, t: Tamano, op: OpcionesCaptura = {}): Promise<Buffer> {
  if (!esUrlLocal(url)) throw new Error('Solo se capturan webs de este PC (localhost).');
  const navegador = op.navegador === undefined ? navegadorPorDefecto() : op.navegador;
  if (!navegador) throw new Error('No encuentro Edge ni Chrome para hacer la captura.');
  const dir = mkdtempSync(join(tmpdir(), 'pos-captura-'));
  const archivo = join(dir, 'captura.png');
  try {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      `--user-data-dir=${join(dir, 'perfil')}`,
      `--window-size=${t.ancho},${t.alto}`,
      `--virtual-time-budget=${op.esperaMs ?? 6000}`,
      `--screenshot=${archivo}`,
      ...(t.agente ? [`--user-agent=${t.agente}`] : []),
      url,
    ];
    await (op.ejecutar ?? ejecutarPorDefecto)(navegador, args, op.timeoutMs ?? 45_000);
    if (!existsSync(archivo)) throw new Error('El navegador no generó la captura.');
    return readFileSync(archivo);
  } finally {
    try {
      // En Windows Edge puede tardar un instante en soltar el perfil; no tapar la foto ya hecha.
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* el perfil temporal se limpia solo con el sistema */
    }
  }
}
