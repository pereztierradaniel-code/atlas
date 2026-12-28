// Archivos del ordenador de Dani para Atlas: buscar por nombre, abrir y enviar.
// Solo dentro de las carpetas permitidas, nunca ocultos ni archivos con secretos.

import { execFile } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { classifyTool } from '../engine/permissions';

type Entorno = Record<string, string | undefined>;

const MAX_RESULTADOS = 15;
const MAX_ENTRADAS = 200_000;
const MAX_MS = 10_000;
const CARPETAS_IGNORADAS = new Set(['node_modules', 'appdata', '$recycle.bin', 'system volume information']);

/** El segundo cerebro, las carpetas personales y las de ATLAS_CARPETAS (separadas por «;»). */
export function carpetasPermitidas(vault: string, env: Entorno = process.env, casa: string = homedir()): string[] {
  const personales = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'OneDrive'].map((d) => join(casa, d));
  const extra = (env.ATLAS_CARPETAS ?? '').split(';').map((s) => s.trim()).filter(Boolean);
  return [...new Set([vault, ...personales, ...extra].map((p) => resolve(p)))];
}

const SECRETO_NOMBRE = /(contrase(ñ|n)a|password|passwd|secret|recovery.?codes?|c(o|ó)digos.?de.?recuperaci|wallet|^claves?\b|^tokens?\.(json|txt)$)/i;
const SECRETO_EXTENSION = new Set(['.db', '.sqlite', '.sqlite3', '.ppk', '.ovpn', '.pem', '.key', '.pfx', '.p12', '.kdbx', '.env']);

/** ¿La ruta huele a claves o datos de sesión? */
export function esSecreto(ruta: string): boolean {
  const nombre = ruta.split(/[\\/]/).pop() ?? '';
  if (classifyTool('Read', { file_path: ruta }).level === 'deny') return true;
  return SECRETO_NOMBRE.test(nombre.normalize('NFC')) || SECRETO_EXTENSION.has(extname(nombre).toLowerCase());
}

// Formas de clave que no deben salir del ordenador aunque el nombre del archivo sea inocente.
const SECRETO_CONTENIDO = /(\b\d{8,10}:[A-Za-z0-9_-]{35}\b|\bsk-[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
// En archivos de configuración, además, cualquier «password/token/api_key = valor».
const ASIGNACION = /(password|passwd|contrase(ñ|n)a|api[_-]?key|secret|token)["']?\s*[:=]\s*["']?[^\s"']{8,}/i;
const CONFIG = new Set(['', '.json', '.ini', '.cfg', '.conf', '.yml', '.yaml', '.toml', '.xml', '.js', '.ts', '.py', '.ps1', '.sh', '.bat']);
const TEXTO = new Set(['', '.txt', '.md', '.json', '.csv', '.log', '.ini', '.cfg', '.conf', '.yml', '.yaml', '.toml', '.xml', '.js', '.ts', '.py', '.ps1', '.sh', '.bat']);

export function contieneClaves(ruta: string): boolean {
  if (!TEXTO.has(extname(ruta).toLowerCase())) return false;
  if (statSync(ruta).size > 2_000_000) return false;
  const texto = readFileSync(ruta, 'utf8');
  return SECRETO_CONTENIDO.test(texto) || (CONFIG.has(extname(ruta).toLowerCase()) && ASIGNACION.test(texto));
}

/** Tipos que se abren sin preguntar: documentos y multimedia. Nada que pueda ejecutar código. */
const SEGUROS = new Set(
  '.pdf .txt .md .csv .log .docx .xlsx .pptx .odt .ods .odp .rtf .epub .jpg .jpeg .png .gif .webp .bmp .heic .mp3 .wav .flac .m4a .ogg .mp4 .mkv .mov .avi .webm .zip .7z .rar'.split(' '),
);

export function esSeguroDeAbrir(ruta: string): boolean {
  try {
    if (statSync(ruta).isDirectory()) return true;
  } catch {
    /* no existe: se decide por la extensión */
  }
  return SEGUROS.has(extname(ruta).toLowerCase());
}

const normalizar = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const VACIAS = new Set('el la los las un una unos unas de del mi mis tu su en y o a al por para con que archivo fichero documento'.split(' '));

function palabrasDe(consulta: string): string[] {
  const todas = normalizar(consulta).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const utiles = todas.filter((p) => !VACIAS.has(p));
  return utiles.length ? utiles : todas;
}

const dentro = (p: string, base: string) => {
  const r = relative(base, p);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

const oculto = (rel: string) => rel.split(/[\\/]/).some((s) => s.startsWith('.') || CARPETAS_IGNORADAS.has(s.toLowerCase()));

/** La ruta si existe, está dentro de las carpetas (también su destino real) y no es oculta ni secreta. */
export function rutaPermitida(ruta: string, carpetas: string[]): string | null {
  const abs = resolve(ruta);
  try {
    const real = realpathSync(abs);
    for (const c of carpetas) {
      let baseReal: string;
      try {
        baseReal = realpathSync(c);
      } catch {
        continue;
      }
      if (!dentro(abs, c) || !dentro(real, baseReal)) continue;
      if (oculto(relative(c, abs)) || oculto(relative(baseReal, real))) return null;
      return esSecreto(abs) || esSecreto(real) ? null : abs;
    }
  } catch {
    return null;
  }
  return null;
}

export interface Busqueda {
  rutas: string[];
  /** Se cortó por tiempo o tamaño: puede haber más. */
  parcial: boolean;
}

/** Busca por palabras del nombre (y de sus carpetas) en las carpetas permitidas. Lo mejor, primero. */
export async function buscarArchivos(consulta: string, carpetas: string[], signal?: AbortSignal): Promise<Busqueda> {
  const palabras = palabrasDe(consulta);
  if (!palabras.length || palabras.join('').length < 2) return { rutas: [], parcial: false };
  const exacto = normalizar(consulta.trim());
  const hallados: { ruta: string; puntos: number; mtime: number }[] = [];
  const vistas = new Set<string>();
  const cola: { dir: string; base: string }[] = carpetas.map((c) => ({ dir: resolve(c), base: resolve(c) }));
  const limite = Date.now() + MAX_MS;
  let entradas = 0;
  let parcial = false;
  for (let i = 0; i < cola.length; i++) {
    if (signal?.aborted || entradas > MAX_ENTRADAS || Date.now() > limite) {
      parcial = true;
      break;
    }
    const { dir, base } = cola[i]!;
    const clave = dir.toLowerCase();
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    const lista = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const d of lista) {
      entradas++;
      if (d.name.startsWith('.') || CARPETAS_IGNORADAS.has(d.name.toLowerCase())) continue;
      const ruta = join(dir, d.name);
      if (d.isDirectory()) cola.push({ dir: ruta, base });
      else if (!d.isFile()) continue;
      const nombre = normalizar(d.name);
      const camino = normalizar(relative(base, ruta));
      const enNombre = palabras.filter((p) => nombre.includes(p)).length;
      const enCamino = palabras.filter((p) => camino.includes(p)).length;
      // Al menos dos tercios de las palabras, y alguna en el propio nombre.
      if (!enNombre || enCamino < Math.ceil((palabras.length * 2) / 3) || esSecreto(ruta)) continue;
      const sinExt = nombre.slice(0, nombre.length - extname(nombre).length);
      const puntos = (nombre === exacto ? 1000 : sinExt === exacto ? 500 : 0) + (enCamino / palabras.length) * 100 + enNombre - (d.isDirectory() ? 0.5 : 0);
      const mtime = (await stat(ruta).catch(() => null))?.mtimeMs ?? 0;
      hallados.push({ ruta, puntos, mtime });
    }
  }
  hallados.sort((a, b) => b.puntos - a.puntos || b.mtime - a.mtime);
  return { rutas: hallados.slice(0, MAX_RESULTADOS).map((h) => h.ruta), parcial };
}

export type Resolucion = { tipo: 'uno'; ruta: string } | { tipo: 'varios'; rutas: string[] } | { tipo: 'ninguno'; motivo: string };

/** De lo que pase el modelo (ruta completa o nombre) a un único archivo, o la lista para elegir. */
export async function resolverArchivo(referencia: string, carpetas: string[], signal?: AbortSignal): Promise<Resolucion> {
  const ref = referencia.trim();
  if (isAbsolute(ref)) {
    const ruta = rutaPermitida(ref, carpetas);
    return ruta
      ? { tipo: 'uno', ruta }
      : { tipo: 'ninguno', motivo: 'Esa ruta no existe, tiene secretos o está fuera de las carpetas donde puedo mirar (ATLAS_CARPETAS).' };
  }
  const { rutas } = await buscarArchivos(ref, carpetas, signal);
  const exactas = rutas.filter((r) => normalizar(basename(r)) === normalizar(ref));
  const candidatas = exactas.length === 1 ? exactas : rutas;
  const permitidas = candidatas.map((r) => rutaPermitida(r, carpetas)).filter((r): r is string => r !== null);
  if (permitidas.length === 1) return { tipo: 'uno', ruta: permitidas[0]! };
  if (permitidas.length) return { tipo: 'varios', rutas: permitidas };
  return { tipo: 'ninguno', motivo: `No encuentro ningún archivo que se llame «${ref}».` };
}

/** Abre con el programa predeterminado. En Windows la ruta va por variable de entorno: nada que escapar. */
export function abrirConSistema(ruta: string): Promise<void> {
  const [exe, args] =
    process.platform === 'win32'
      ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; Invoke-Item -LiteralPath $env:ATLAS_ABRIR"]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [ruta]];
  return new Promise((ok, ko) => {
    execFile(exe as string, args as string[], { env: { ...process.env, ATLAS_ABRIR: ruta }, windowsHide: true, timeout: 20_000 }, (err) =>
      err ? ko(new Error('Windows no ha podido abrirlo')) : ok(),
    );
  });
}

export const nombreDe = (ruta: string) => ruta.split(sep).pop() ?? ruta;
