// Cómo se agrupan las notas en estructuras: una por proyecto (de Empresa/, Personal/, Sistema/ o el antiguo
// Proyectos/) y por carpeta principal, con su color. Lo usan la pantalla de la araña y el panel de salud.

import { FOLDER_COLORS, hash, topFolder, type GraphNote } from './graph';

export type RGB = [number, number, number];

export const MIN_NOTES = 3;
export const MIN_WORDS = 1500;
export const MAX_STRUCTURES = 18;
export const OTHER_KEY = 'otros';
export interface Group {
  key: string;
  name: string;
  notes: GraphNote[];
  words: number;
}

/** Nota a la que va la araña: la exacta o, en una búsqueda por carpeta, la mayor de esa carpeta. */
export function noteFor(notes: GraphNote[], path: string): GraphNote | null {
  const exact = notes.find((n) => n.path === path);
  if (exact) return exact;
  const inFolder = notes.filter((n) => n.folder === path || n.folder.startsWith(`${path}/`));
  return inFolder.sort((a, b) => b.words - a.words)[0] ?? null;
}

/** Primera de esas rutas que existe: si han borrado o renombrado la nota de destino, vale la siguiente. */
export function destino(notes: GraphNote[], ...paths: (string | null)[]): string | null {
  for (const p of paths) {
    const n = p ? noteFor(notes, p) : null;
    if (n) return n.path;
  }
  return null;
}

/** Estructura nueva: niveles que ocupa como mínimo un proyecto (Empresa/<área>/<cliente>, Sistema/<proyecto>). */
const PROJECT_DEPTH: Record<string, number> = { Empresa: 3, Personal: 2, Sistema: 2 };

/**
 * Estructura natural de una nota: su proyecto o su carpeta principal. En la estructura nueva el proyecto es la
 * primera carpeta con EnCurso.md a partir de ese nivel (p. ej. Personal/Formacion/<X>) o, sin ella, la de ese
 * nivel. En la vieja, Proyectos/<X> (también la nota Proyectos/<X>.md).
 */
function naturalKey(note: GraphNote, projects: Set<string>, tracked: Set<string>): string {
  const parts = note.folder.split('/');
  const depth = PROJECT_DEPTH[parts[0]!];
  if (depth && parts.length >= depth) {
    for (let i = depth; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      if (tracked.has(dir)) return dir;
    }
    return parts.slice(0, depth).join('/');
  }
  if (parts[0] === 'Proyectos') {
    if (parts[1]) return `Proyectos/${parts[1]}`;
    const base = note.path.replace(/^.*\//, '').replace(/\.md$/i, '');
    if (projects.has(base)) return `Proyectos/${base}`;
  }
  return topFolder(note.folder);
}

const nameOf = (key: string) => {
  if (key === '') return 'raíz';
  const parts = key.split('/');
  return parts[0]! in PROJECT_DEPTH ? parts.at(-1)! : key.replace(/^Proyectos\//, '');
};

/** Agrupa las notas en estructuras; las carpetas pequeñas (y las que no caben) van a «otros». */
export function groupNotes(notes: GraphNote[]): Group[] {
  const projects = new Set(notes.map((n) => n.folder.split('/')).filter((p) => p[0] === 'Proyectos' && p[1]).map((p) => p[1]!));
  const tracked = new Set(notes.filter((n) => /(^|\/)EnCurso\.md$/i.test(n.path)).map((n) => n.folder));
  const map = new Map<string, GraphNote[]>();
  for (const n of notes) {
    const key = naturalKey(n, projects, tracked);
    map.set(key, [...(map.get(key) ?? []), n]);
  }
  const words = (list: GraphNote[]) => list.reduce((s, n) => s + n.words, 0);
  let groups: Group[] = [...map].map(([key, list]) => ({ key, name: nameOf(key), notes: list, words: words(list) }));
  const big = (g: Group) => g.notes.length >= MIN_NOTES || g.words >= MIN_WORDS;
  const rest: GraphNote[] = groups.filter((g) => !big(g)).flatMap((g) => g.notes);
  groups = groups.filter(big).sort((a, b) => b.words - a.words || a.key.localeCompare(b.key));
  const room = MAX_STRUCTURES - (rest.length || groups.length > MAX_STRUCTURES ? 1 : 0);
  for (const g of groups.splice(room)) rest.push(...g.notes);
  if (rest.length) groups.push({ key: OTHER_KEY, name: OTHER_KEY, notes: rest, words: words(rest) });
  return groups.sort((a, b) => a.key.localeCompare(b.key));
}

const EXTRA: RGB[] = [
  [62, 224, 143],
  [255, 138, 76],
  [106, 168, 255],
  [232, 107, 208],
  [120, 230, 220],
  [250, 210, 90],
  [190, 150, 255],
  [255, 120, 150],
];
export function colorOfKey(key: string): RGB {
  const top = key.split('/')[0] ?? '';
  if (key in FOLDER_COLORS && top !== 'Proyectos') return hex(FOLDER_COLORS[key]!);
  return EXTRA[hash(key) % EXTRA.length]!;
}
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
