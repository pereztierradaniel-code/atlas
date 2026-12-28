// Worktree git automático (decisión 8): si otra terminal con agente ya escribe en el mismo repositorio,
// la nueva trabaja en un worktree propio con su rama, para que no se pisen los cambios.
// Los worktrees van junto al repo, en `<carpeta de proyectos>/.worktrees/<repo>-<id>`, y NO se borran
// solos al cerrar la terminal (pueden tener trabajo sin guardar).

import { execFile } from 'node:child_process';
import { basename, dirname, join, relative, sep } from 'node:path';

export type Git = (args: string[], cwd: string) => Promise<{ ok: boolean; salida: string }>;

export const gitReal: Git = (args, cwd) =>
  new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true, timeout: 20_000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, salida: String(err ? stderr || err.message : stdout).trim() });
    });
  });

const norm = (p: string) => (sep === '\\' ? p.replace(/\//g, '\\').toLowerCase() : p);

/** Raíz del repositorio que contiene la carpeta, o null si no es un repo git. */
export async function raizRepo(carpeta: string, git: Git = gitReal): Promise<string | null> {
  const r = await git(['rev-parse', '--show-toplevel'], carpeta);
  if (!r.ok || !r.salida) return null;
  return sep === '\\' ? r.salida.replace(/\//g, '\\') : r.salida;
}

export function mismoRepo(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && norm(a) === norm(b);
}

export interface Destino {
  /** Carpeta donde arranca la terminal. */
  cwd: string;
  /** Worktree creado (null = se trabaja en la carpeta original). */
  worktree: string | null;
  aviso?: string;
}

/**
 * Crea el worktree de la sesión. Si la carpeta era una subcarpeta del repo, se arranca en la misma
 * subcarpeta dentro del worktree. Si git no puede (repo sin commits, por ejemplo), se arranca en la
 * carpeta original con un aviso.
 */
export async function crearWorktree(carpeta: string, repo: string, sesionId: string, git: Git = gitReal): Promise<Destino> {
  const corto = sesionId.replace(/[^0-9a-f]/gi, '').slice(0, 8) || 'sesion';
  // Nombre válido para carpeta y rama git aunque el repo tenga espacios o acentos («Mi Web» → «Mi-Web»).
  const limpio = basename(repo).replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'repo';
  const nombre = `${limpio}-${corto}`;
  const destino = join(dirname(repo), '.worktrees', nombre);
  const rama = `terminal/${nombre}`;
  const r = await git(['worktree', 'add', '-b', rama, destino, 'HEAD'], repo);
  if (!r.ok) {
    return {
      cwd: carpeta,
      worktree: null,
      aviso: 'Otra terminal ya escribe en este repositorio y no se pudo crear un worktree (¿el repo no tiene commits?). Las dos trabajarán en la misma carpeta.',
    };
  }
  const sub = relative(repo, carpeta);
  return { cwd: sub && !sub.startsWith('..') ? join(destino, sub) : destino, worktree: destino };
}
