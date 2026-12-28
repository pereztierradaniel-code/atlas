// Boveda de Obsidian (segundo cerebro) en solo lectura: listado, notas, enlaces [[...]] y busqueda.
// No hace falta tener Obsidian abierto: la boveda es una carpeta de archivos .md.
// Las rutas que llegan del cliente se validan para no salir nunca de la boveda.

import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { ApiError, notFound } from './http';

export interface VaultNote {
  /** Ruta relativa a la boveda, con '/'. */
  path: string;
  title: string;
  /** Carpeta relativa ('' en la raiz). */
  folder: string;
  mtime: string;
  size: number;
}

export interface NoteDetail extends Omit<VaultNote, 'size'> {
  content: string;
  /** Cada destino [[...]] tal como aparece (sin alias) y la nota a la que lleva, o null si no existe. */
  links: Record<string, string | null>;
  /** Notas que enlazan a esta. */
  backlinks: { path: string; title: string }[];
}

export interface SearchHit {
  path: string;
  title: string;
  folder: string;
  snippet: string;
  inTitle: boolean;
}

const MAX_NOTE_BYTES = 2 * 1024 * 1024;
const SNIPPET_CHARS = 160;
// [[destino]], [[destino|alias]], [[destino#encabezado]] y tambien los incrustados ![[...]].
const WIKI_LINK = /\[\[([^\]\n]+?)\]\]/g;

/**
 * Carpetas que nunca se muestran: ocultas (.obsidian, .git), node_modules y las excluidas de primer nivel.
 * Sin distinguir mayusculas: en Windows «copias/» es la misma carpeta que «Copias/».
 */
function skipDir(name: string, depth: number, exclude: string[]): boolean {
  const n = name.normalize('NFC').toLowerCase();
  return n.startsWith('.') || n === 'node_modules' || (depth === 0 && exclude.some((e) => e.normalize('NFC').toLowerCase() === n));
}

function describe(path: string, st: Stats): VaultNote {
  const folder = posix.dirname(path);
  return { path, title: posix.basename(path, posix.extname(path)), folder: folder === '.' ? '' : folder, mtime: st.mtime.toISOString(), size: st.size };
}

export async function listNotes(root: string, exclude: string[] = []): Promise<VaultNote[]> {
  const notes: VaultNote[] = [];
  const walk = async (dir: string, rel: string, depth: number) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    // Los enlaces simbolicos no son ni carpeta ni archivo aqui: se ignoran y no pueden sacar de la boveda.
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!skipDir(e.name, depth, exclude)) await walk(join(dir, e.name), path, depth + 1);
      } else if (e.isFile() && !e.name.startsWith('.') && e.name.toLowerCase().endsWith('.md')) {
        // Una nota que desaparece o esta bloqueada (Obsidian, OneDrive) no tumba el listado.
        const st = await stat(join(dir, e.name)).catch(() => null);
        if (st) notes.push(describe(path, st));
      }
    }
  };
  await walk(root, '', 0);
  return notes.sort((a, b) => a.path.localeCompare(b.path));
}

/** Destinos [[...]] de una nota, sin alias y sin repetir. */
export function wikiTargets(content: string): string[] {
  const targets = new Set<string>();
  for (const m of content.matchAll(WIKI_LINK)) {
    const target = m[1]!.split('|')[0]!.trim();
    if (target) targets.add(target);
  }
  return [...targets];
}

/** Resuelve un [[destino]] como Obsidian: ruta relativa o desde la raiz, o por nombre (el de ruta mas corta). */
export function resolveWikiLink(target: string, fromPath: string, paths: string[]): string | null {
  let t = target.split('|')[0]!.split('#')[0]!.trim().replace(/\\/g, '/');
  if (!t) return null;
  if (!t.toLowerCase().endsWith('.md')) t += '.md';
  const byLower = new Map(paths.map((p) => [p.toLowerCase(), p]));
  const find = (p: string) => (p === '..' || p.startsWith('../') ? null : (byLower.get(p.toLowerCase()) ?? null));
  if (t.includes('/')) {
    const fromDir = posix.dirname(fromPath);
    return find(posix.normalize(posix.join(fromDir === '.' ? '' : fromDir, t))) ?? find(posix.normalize(t.replace(/^\/+/, '')));
  }
  const name = t.toLowerCase();
  const matches = paths.filter((p) => posix.basename(p).toLowerCase() === name);
  return matches.sort((a, b) => a.length - b.length || a.localeCompare(b))[0] ?? null;
}

/** Valida una ruta del cliente y devuelve el archivo real, siempre dentro de la boveda. */
async function notePath(root: string, relPath: string, exclude: string[]): Promise<{ full: string; path: string }> {
  const invalid = new ApiError(400, 'Ruta de nota no válida');
  const rel = relPath.replace(/\\/g, '/');
  if (!rel || rel.includes('\0') || rel.startsWith('/') || isAbsolute(relPath) || /^[a-zA-Z]:/.test(rel)) throw invalid;
  const path = posix.normalize(rel);
  const parts = path.split('/');
  if (parts.includes('..') || !path.toLowerCase().endsWith('.md')) throw invalid;
  if (parts.slice(0, -1).some((p, i) => skipDir(p, i, exclude)) || parts.at(-1)!.startsWith('.')) throw invalid;
  let realRoot: string;
  let full: string;
  try {
    realRoot = await realpath(root);
    full = await realpath(resolve(root, ...parts));
  } catch {
    throw notFound('Nota');
  }
  const inside = relative(realRoot, full);
  if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) throw invalid;
  // Las mismas reglas sobre la ruta real: un enlace simbolico o junction no puede llevar a una carpeta oculta o excluida.
  const real = inside.split(sep);
  if (real.slice(0, -1).some((p, i) => skipDir(p, i, exclude)) || real.at(-1)!.startsWith('.') || !real.at(-1)!.toLowerCase().endsWith('.md')) throw invalid;
  return { full, path };
}

export async function readNote(root: string, relPath: string, exclude: string[] = []): Promise<NoteDetail> {
  const { full, path } = await notePath(root, relPath, exclude);
  const st = await stat(full);
  if (!st.isFile()) throw notFound('Nota');
  if (st.size > MAX_NOTE_BYTES) throw new ApiError(400, 'La nota es demasiado grande para mostrarla');
  const content = await readFile(full, 'utf8');

  const notes = await listNotes(root, exclude);
  const paths = notes.map((n) => n.path);
  // Sin prototipo: un destino [[constructor]] o [[__proto__]] es un destino mas.
  const links: Record<string, string | null> = Object.create(null);
  for (const t of wikiTargets(content)) links[t] = resolveWikiLink(t, path, paths);

  const backlinks: NoteDetail['backlinks'] = [];
  for (const n of notes) {
    if (n.path === path || n.size > MAX_NOTE_BYTES) continue;
    const other = await readFile(join(root, n.path), 'utf8').catch(() => '');
    if (wikiTargets(other).some((t) => resolveWikiLink(t, n.path, paths) === path)) backlinks.push({ path: n.path, title: n.title });
  }

  const { size: _size, ...info } = describe(path, st);
  return { ...info, content, links, backlinks };
}

/** Minusculas y sin tildes, para buscar «decision» y encontrar «Decisión». */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Posicion en el texto original de la primera coincidencia en el texto plegado (-1 si no hay). */
function foldedIndexOf(content: string, needle: string): number {
  let folded = '';
  const origin: number[] = [];
  for (let i = 0; i < content.length; i++) {
    const f = fold(content[i]!);
    folded += f;
    for (let k = 0; k < f.length; k++) origin.push(i);
  }
  const at = folded.indexOf(needle);
  return at < 0 ? -1 : origin[at]!;
}

function snippetAt(content: string, index: number): string {
  const start = Math.max(0, index - 60);
  const text = content.slice(start, start + SNIPPET_CHARS).replace(/\s+/g, ' ').trim();
  return (start > 0 ? '…' : '') + text + (start + SNIPPET_CHARS < content.length ? '…' : '');
}

export async function searchNotes(root: string, q: string, exclude: string[] = [], limit = 50): Promise<SearchHit[]> {
  const needle = fold(q.trim());
  if (needle.length < 2) return [];
  const hits: SearchHit[] = [];
  for (const n of await listNotes(root, exclude)) {
    if (n.size > MAX_NOTE_BYTES) continue;
    const raw = await readFile(join(root, n.path), 'utf8').catch(() => null);
    if (raw === null) continue;
    const content = raw.normalize('NFC');
    const inTitle = fold(n.title).includes(needle);
    const index = foldedIndexOf(content, needle);
    if (!inTitle && index < 0) continue;
    hits.push({ path: n.path, title: n.title, folder: n.folder, snippet: snippetAt(content, Math.max(0, index)), inTitle });
  }
  hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || a.path.localeCompare(b.path));
  return hits.slice(0, limit);
}

/** Nodo del grafo de la boveda (GET /api/vault/graph). */
export interface GraphNote {
  path: string;
  title: string;
  folder: string;
  mtime: string;
  /** Numero de palabras. */
  words: number;
  /** Encabezados de nivel 1 a 3, sin almohadillas ni repetidos (como mucho 24). */
  heads: string[];
  /** Notas a las que enlaza con [[...]], ya resueltas, sin repetir y sin la propia nota. */
  links: string[];
  /** Tamano del archivo en bytes. */
  size: number;
  /** Enlaces [[...]] que no llevan a ninguna nota (sin repetir). */
  broken: string[];
}

export interface VaultGraph {
  notes: GraphNote[];
}

const MAX_HEADS = 24;
const HEADING = /^ {0,3}(#{1,3})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(```|~~~)/;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu;

/** Encabezados de nivel 1 a 3 fuera de los bloques de codigo, sin repetir. */
function noteHeads(content: string): string[] {
  const heads = new Set<string>();
  let fence: string | null = null;
  for (const line of content.split(/\r?\n/)) {
    const f = FENCE.exec(line);
    if (f) {
      if (!fence) fence = f[1]!;
      else if (f[1] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const m = HEADING.exec(line);
    if (m) heads.add(m[2]!.trim());
    if (heads.size >= MAX_HEADS) break;
  }
  return [...heads];
}

const countWords = (content: string) => content.match(WORD)?.length ?? 0;

// Cache en memoria por boveda y exclusiones. La firma (ruta, mtime y tamano de cada nota)
// cambia si se edita, aparece o desaparece cualquier nota, y entonces se recalcula todo.
const graphCache = new Map<string, { signature: string; graph: VaultGraph }>();
const graphBuilds = new Map<string, { signature: string; promise: Promise<VaultGraph> }>();

export async function vaultGraph(root: string, exclude: string[] = []): Promise<VaultGraph> {
  const list = await listNotes(root, exclude);
  const key = JSON.stringify([resolve(root), exclude]);
  const signature = list.map((n) => `${n.path}\0${n.mtime}\0${n.size}`).join('\n');
  const cached = graphCache.get(key);
  if (cached && cached.signature === signature) return cached.graph;
  // Peticiones simultaneas con la misma firma comparten una sola reconstruccion.
  const running = graphBuilds.get(key);
  if (running && running.signature === signature) return running.promise;
  const promise = buildGraph(root, list).then(
    (graph) => {
      graphCache.set(key, { signature, graph });
      return graph;
    },
  );
  graphBuilds.set(key, { signature, promise });
  try {
    return await promise;
  } finally {
    if (graphBuilds.get(key)?.promise === promise) graphBuilds.delete(key);
  }
}

async function buildGraph(root: string, list: VaultNote[]): Promise<VaultGraph> {
  const paths = list.map((n) => n.path);
  const notes: GraphNote[] = [];
  for (const n of list) {
    const { size, ...info } = n;
    const node: GraphNote = { ...info, words: 0, heads: [], links: [], size, broken: [] };
    if (size <= MAX_NOTE_BYTES) {
      const content = await readFile(join(root, n.path), 'utf8').catch(() => null);
      if (content !== null) {
        const links = new Set<string>();
        const broken = new Set<string>();
        for (const t of wikiTargets(content)) {
          const to = resolveWikiLink(t, n.path, paths);
          if (!to) broken.add(t);
          else if (to !== n.path) links.add(to);
        }
        node.broken = [...broken];
        node.words = countWords(content);
        node.heads = noteHeads(content);
        node.links = [...links];
      }
    }
    notes.push(node);
  }
  return { notes };
}
