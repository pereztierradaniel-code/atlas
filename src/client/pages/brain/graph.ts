// Datos comunes del grafo del Cerebro: la nota tal como la da la API, colores por carpeta y utilidades
// deterministas (semilla y hash) para que las galaxias salgan igual en cada visita.

export interface GraphNote {
  path: string;
  title: string;
  folder: string;
  mtime: string;
  words: number;
  heads: string[];
  links: string[];
  /** Tamaño en bytes y enlaces [[...]] sin destino (para la salud del cerebro; opcionales en datos antiguos). */
  size?: number;
  broken?: string[];
}

export const FOLDER_COLORS: Record<string, string> = {
  Memoria: '#3fd8e8',
  Tareas: '#ff4f7e',
  Proyectos: '#f5b942',
  Empresa: '#f5b942',
  Personal: '#9be15d',
  Sistema: '#6aa8ff',
  Graphify: '#a77bff',
  'Sistema/Graphify': '#a77bff',
  '': '#dfe6ee',
};
const EXTRA_COLORS = ['#3ee08f', '#ff8a4c', '#6aa8ff', '#e86bd0'];

export const topFolder = (folder: string) => folder.split('/')[0] ?? '';

export function folderColor(folder: string): string {
  const top = topFolder(folder);
  if (top in FOLDER_COLORS) return FOLDER_COLORS[top]!;
  let h = 0;
  for (const c of top) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return EXTRA_COLORS[h % EXTRA_COLORS.length]!;
}

/** Generador pseudoaleatorio con semilla: el grafo sale igual en cada visita. */
export function seeded(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

export function hash(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}
