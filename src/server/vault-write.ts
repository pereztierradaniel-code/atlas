// Escritura en la bóveda de Obsidian (rediseño 2026-12, entrega C). Todo lo que escribe el dashboard
// pasa por safeVaultPath: ruta relativa, solo .md, dentro de la raíz real (también tras enlaces y
// junctions), sin carpetas ocultas ni excluidas y sin nombres que Windows trate de forma especial.
// La escritura es atómica (temporal + renombrar) y con control de cambios (409 si cambió en Obsidian).
// Borrar nunca borra: mueve a «Papelera/» dentro de la bóveda.

import { randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ApiError, notFound } from './http';

export const MAX_RUTA = 400;
export const MAX_NOTA_BYTES = 1_000_000;
export const PAPELERA = 'Papelera';

const RESERVADO = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
// eslint-disable-next-line no-control-regex
const PROHIBIDO = /[<>:"|?*\u0000-\u001f]/;

const invalida = () => new ApiError(400, 'Ruta de nota no válida');

/** Igual que la lectura: ocultas, node_modules y excluidas de primer nivel (sin distinguir mayúsculas). */
function saltar(nombre: string, nivel: number, exclude: string[]): boolean {
  const n = nombre.normalize('NFC').toLowerCase();
  return n.startsWith('.') || n === 'node_modules' || (nivel === 0 && exclude.some((e) => e.normalize('NFC').toLowerCase() === n));
}

function dentro(raiz: string, x: string): string[] | null {
  const r = relative(raiz, x);
  if (r === '') return [];
  if (r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r)) return null;
  return r.split(sep);
}

async function existe(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

export interface RutaSegura {
  /** Ruta absoluta real donde se escribe. */
  full: string;
  /** Ruta relativa con «/», tal como la ve Obsidian. */
  path: string;
}

export async function safeVaultPath(root: string, relPath: string, exclude: string[] = []): Promise<RutaSegura> {
  if (typeof relPath !== 'string' || !relPath || relPath.length > MAX_RUTA) throw invalida();
  // UNC (\\servidor, //servidor) y rutas de dispositivo (\\?\, \\.\) antes de normalizar barras.
  if (/^[\\/]{2}/.test(relPath)) throw invalida();
  const rel = relPath.replace(/\\/g, '/');
  if (rel.startsWith('/') || isAbsolute(relPath) || /^[a-zA-Z]:/.test(rel)) throw invalida();
  const parts = rel.split('/');
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || p.startsWith('.') || PROHIBIDO.test(p) || RESERVADO.test(p) || /[. ]$/.test(p)) throw invalida();
  }
  const nombre = parts.at(-1)!;
  if (!nombre.toLowerCase().endsWith('.md') || nombre.length <= 3) throw invalida();
  if (parts.slice(0, -1).some((p, i) => saltar(p, i, exclude))) throw invalida();

  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    throw new ApiError(503, 'No encuentro la bóveda de Obsidian');
  }
  // El antepasado más profundo que ya existe se resuelve de verdad (enlaces y junctions incluidos);
  // lo que falta por debajo no existe todavía y se crea dentro de él.
  let k = parts.length - 1;
  let base = realRoot;
  for (; k >= 0; k--) {
    const cand = resolve(realRoot, ...parts.slice(0, k));
    if (await existe(cand)) {
      try {
        base = await realpath(cand);
      } catch {
        throw invalida();
      }
      break;
    }
  }
  const real = dentro(realRoot, base);
  if (!real || real.some((p, i) => saltar(p, i, exclude))) throw invalida();
  const full = resolve(base, ...parts.slice(k));
  if (!dentro(realRoot, full)) throw invalida();
  // Si el archivo ya existe, su destino real también tiene que quedar dentro y ser .md.
  if (await existe(full)) {
    let destino: string;
    try {
      destino = await realpath(full);
    } catch {
      throw invalida();
    }
    const d = dentro(realRoot, destino);
    if (!d || !d.length || d.slice(0, -1).some((p, i) => saltar(p, i, exclude)) || !d.at(-1)!.toLowerCase().endsWith('.md')) throw invalida();
  }
  return { full, path: parts.join('/') };
}

export interface Escrita {
  path: string;
  mtime: string;
}

export async function writeNote(
  root: string,
  relPath: string,
  content: string,
  exclude: string[] = [],
  opts: { expectedMtime?: string | null; create?: boolean } = {},
): Promise<Escrita> {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_NOTA_BYTES) throw new ApiError(400, 'La nota es demasiado grande');
  const { full, path } = await safeVaultPath(root, relPath, exclude);
  let actual: Awaited<ReturnType<typeof stat>> | null = null;
  try {
    actual = await stat(full);
  } catch {
    actual = null;
  }
  if (actual && !actual.isFile()) throw invalida();
  if (actual && opts.create) throw new ApiError(409, 'Ya existe una nota con ese nombre');
  if (opts.expectedMtime !== undefined && opts.expectedMtime !== null) {
    if (!actual) throw new ApiError(409, 'La nota se ha borrado o movido en Obsidian');
    if (actual.mtime.toISOString() !== opts.expectedMtime) throw new ApiError(409, 'La nota ha cambiado en Obsidian desde que la abriste');
  }
  await mkdir(dirname(full), { recursive: true });
  const tmp = join(dirname(full), `.${basename(full)}.${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, content, { encoding: 'utf8', flag: 'wx' });
    await rename(tmp, full);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
  return { path, mtime: (await stat(full)).mtime.toISOString() };
}

/** Mueve una nota a «Papelera/<carpeta>/» dentro de la bóveda, sin pisar. Devuelve la ruta nueva. */
export async function moveToTrash(root: string, relPath: string, exclude: string[] = []): Promise<string> {
  const origen = await safeVaultPath(root, relPath, exclude);
  if (!(await existe(origen.full))) throw notFound('Nota');
  const partes = origen.path.split('/');
  const nombre = partes.at(-1)!.slice(0, -3);
  const carpeta = partes.length > 1 ? partes.at(-2)! : '';
  for (let n = 1; n < 100; n++) {
    const candidato = [PAPELERA, carpeta, `${nombre}${n > 1 ? ` (${n})` : ''}.md`].filter(Boolean).join('/');
    const destino = await safeVaultPath(root, candidato, exclude);
    if (await existe(destino.full)) continue;
    await mkdir(dirname(destino.full), { recursive: true });
    await rename(origen.full, destino.full);
    return destino.path;
  }
  throw new ApiError(409, 'La papelera ya tiene demasiadas copias de esa nota');
}
