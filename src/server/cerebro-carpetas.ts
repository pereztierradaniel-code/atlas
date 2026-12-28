// Carpetas del segundo cerebro donde puede vivir un proyecto: la estructura nueva
// (Empresa/<área>/<cliente>, Personal/..., Sistema/...) y la vieja (Proyectos/<X>).

import { readdirSync, type Dirent } from 'node:fs';
import { join } from 'node:path';

const RAICES = ['Proyectos', 'Empresa', 'Personal', 'Sistema'];
const IGNORADAS = new Set(['node_modules', 'Copias']);

export interface CarpetaCerebro {
  /** Ruta relativa al cerebro, con «/». */
  rel: string;
  nombre: string;
  entradas: Dirent[];
}

/** Las carpetas de proyecto y sus subcarpetas, en orden estable. No sigue enlaces ni uniones. */
export function carpetasDeProyectos(vaultPath: string, niveles = 5): CarpetaCerebro[] {
  const out: CarpetaCerebro[] = [];
  const bajar = (rel: string, nombre: string, nivel: number) => {
    let entradas: Dirent[];
    try {
      entradas = readdirSync(join(vaultPath, ...rel.split('/')), { withFileTypes: true });
    } catch {
      return; // no existe (todavía) o no se puede leer
    }
    entradas.sort((a, b) => a.name.localeCompare(b.name));
    out.push({ rel, nombre, entradas });
    if (nivel >= niveles) return;
    for (const d of entradas) {
      if (d.isDirectory() && !d.name.startsWith('.') && !IGNORADAS.has(d.name)) bajar(`${rel}/${d.name}`, d.name, nivel + 1);
    }
  };
  for (const raiz of RAICES) bajar(raiz, raiz, 0);
  return out;
}
