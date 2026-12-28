// Especialistas de una planta: las mismas fichas que usa la app de Claude en la carpeta del piso.
// Fijos en `.claude/agents`; suplentes en `.claude/agentes-suplentes` (solo si ningún fijo sirve).
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const NOMBRE_ESPECIALISTA = /^[a-z0-9-]{1,60}$/;
const MAX_FICHA = 6000;
const CARPETAS = [
  { carpeta: 'agents', suplente: false },
  { carpeta: 'agentes-suplentes', suplente: true },
] as const;

export interface Especialista {
  nombre: string;
  descripcion: string;
  modelo: string | null;
  suplente: boolean;
  instrucciones: string;
  /** Herramientas que la ficha quita (disallowedTools). */
  prohibidas: string[];
  /** Únicas herramientas que la ficha deja (tools); null = no lo dice. */
  permitidas: string[] | null;
  /** false = cabecera ausente o con una lista que no se entiende: no sirve como rol de terminal. */
  cabeceraValida: boolean;
}

export function leerEspecialista(cwd: string, nombre: string): Especialista | null {
  if (!NOMBRE_ESPECIALISTA.test(nombre)) return null;
  for (const { carpeta, suplente } of CARPETAS) {
    let texto: string;
    try {
      const ruta = join(cwd, '.claude', carpeta, `${nombre}.md`);
      // Un enlace simbólico podría apuntar fuera de la carpeta: solo archivos normales.
      if (!lstatSync(ruta).isFile()) continue;
      // Sin el BOM que añade PowerShell, que esconde la cabecera.
      texto = readFileSync(ruta, 'utf8').replace(/^\uFEFF/, '');
    } catch {
      continue;
    }
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(texto);
    const cabecera = m?.[1] ?? '';
    const campo = (c: string) => new RegExp(`^${c}:[ \\t]*(.+?)\\r?$`, 'm').exec(cabecera)?.[1] ?? null;
    // Lista en una línea, separada por comas. null = no está; undefined = está pero no se entiende.
    const lista = (c: string): string[] | null | undefined => {
      if (!new RegExp(`^${c}[ \\t]*:`, 'm').test(cabecera)) return null;
      const herramientas = campo(c)?.split(',').map((h) => h.trim());
      return herramientas?.every((h) => /^[A-Za-z][\w-]{0,100}$/.test(h)) ? herramientas : undefined;
    };
    const prohibidas = lista('disallowedTools');
    const permitidas = lista('tools');
    return {
      nombre,
      descripcion: campo('description') ?? '',
      modelo: campo('model'),
      suplente,
      prohibidas: prohibidas ?? [],
      permitidas: permitidas ?? null,
      cabeceraValida: m !== null && prohibidas !== undefined && permitidas !== undefined,
      instrucciones: (m?.[2] ?? texto).trim().slice(0, MAX_FICHA),
    };
  }
  return null;
}

export function listarEspecialistas(cwd: string): Especialista[] {
  const vistos = new Set<string>();
  return CARPETAS.flatMap(({ carpeta }) => {
    try {
      return readdirSync(join(cwd, '.claude', carpeta))
        .filter((f) => f.endsWith('.md'))
        .sort()
        .filter((f) => !vistos.has(f) && vistos.add(f))
        .flatMap((f) => leerEspecialista(cwd, f.slice(0, -3)) ?? []);
    } catch {
      return [];
    }
  });
}

/** Bloque para el prompt del coordinador. Vacío si la planta no tiene especialistas. */
export function textoEspecialistas(cwd: string): string {
  const todos = listarEspecialistas(cwd);
  if (!todos.length) return '';
  const linea = (e: Especialista) => `- ${e.nombre}${e.modelo ? ` (claude-${e.modelo})` : ''}: ${e.descripcion}`;
  const fijos = todos.filter((e) => !e.suplente);
  const suplentes = todos.filter((e) => e.suplente);
  return [
    '## Especialistas de esta planta',
    'En lanzar_equipo pon su nombre en «especialista» y recibirá sus instrucciones. Usa solo los necesarios, con las herramientas WebSearch y WebFetch si debe buscar.',
    ...fijos.map(linea),
    ...(suplentes.length ? ['Suplentes (solo si ningún fijo sirve):', ...suplentes.map(linea)] : []),
    'Si un resultado acaba con «Skill recomendada», decides tú según las reglas del piso: las automáticas si cumplen su condición; las demás se preguntan a Dani.',
  ].join('\n');
}
