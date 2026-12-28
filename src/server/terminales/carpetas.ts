// Validación de la carpeta donde arranca una terminal (decisión 7: una carpeta por proyecto, la crea Dani).
// Reglas: ruta absoluta local, existe, es carpeta, y su ruta REAL (resolviendo enlaces y uniones) está
// dentro de una raíz permitida (nunca la raíz misma). Los archivos de secretos a la vista no bloquean,
// pero salen como avisos que Dani tiene que aceptar antes de arrancar (paso 3).

import { readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface ResultadoCarpeta {
  ok: boolean;
  /** Ruta real validada (solo si ok). */
  ruta?: string;
  errores: string[];
  /** Archivos que parecen secretos (nombres, nunca contenido). */
  avisos: string[];
}

/** Nombres que suelen guardar secretos. `.env.example` y parecidos no cuentan. */
const SECRETO = [
  /^\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks|ppk)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^(credentials|secrets?|service-account)[\w.-]*\.json$/i,
  /^\.(npmrc|pypirc|netrc)$/i,
];
const NO_SECRETO = /^\.env\.(example|sample|template|dist)$/i;
/** Subcarpetas de primer nivel que también se miran (donde suelen acabar las claves). */
const SUBCARPETAS = new Set(['config', '.secrets', 'secrets', 'keys', '.ssh']);
const MAX_ENTRADAS = 2000;

export function pareceSecreto(nombre: string): boolean {
  return !NO_SECRETO.test(nombre) && SECRETO.some((r) => r.test(nombre));
}

function dentroDe(raiz: string, ruta: string): boolean {
  const rel = relative(raiz, ruta);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function real(p: string): string | null {
  try {
    return realpathSync.native(p);
  } catch {
    return null;
  }
}

function buscarSecretos(carpeta: string): string[] {
  const out: string[] = [];
  let vistos = 0;
  const mirar = (dir: string, prefijo: string, bajar: boolean) => {
    let entradas;
    try {
      entradas = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of entradas) {
      if (++vistos > MAX_ENTRADAS) return;
      if (d.isFile() && pareceSecreto(d.name)) out.push(prefijo + d.name);
      else if (bajar && d.isDirectory() && SUBCARPETAS.has(d.name.toLowerCase())) mirar(join(dir, d.name), `${prefijo}${d.name}/`, false);
    }
  };
  mirar(carpeta, '', true);
  return out.sort();
}

export function validarCarpeta(entrada: unknown, raices: readonly string[]): ResultadoCarpeta {
  const fallo = (msg: string): ResultadoCarpeta => ({ ok: false, errores: [msg], avisos: [] });
  if (typeof entrada !== 'string' || entrada.trim() === '') return fallo('Elige una carpeta.');
  const txt = entrada.trim();
  if (txt.length > 400 || txt.includes('\0')) return fallo('La ruta no es válida.');
  if (txt.startsWith('\\\\') || txt.startsWith('//')) return fallo('Solo se admiten carpetas de este PC, no de red.');
  if (!isAbsolute(txt)) return fallo('La ruta tiene que ser completa (p. ej. C:\\Users\\…\\Proyectos\\mi-web).');

  const ruta = real(resolve(txt));
  if (!ruta) return fallo('La carpeta no existe. Créala primero dentro de la carpeta de proyectos.');
  try {
    if (!statSync(ruta).isDirectory()) return fallo('Eso es un archivo, no una carpeta.');
  } catch {
    return fallo('No se puede leer la carpeta.');
  }

  const raicesReales = raices.map((r) => real(resolve(r))).filter((r): r is string => r !== null);
  if (raicesReales.length === 0) return fallo('No existe ninguna carpeta raíz de proyectos (configura TERMINALES_RAICES).');
  // Windows no distingue mayúsculas: se compara en minúsculas.
  const norm = (p: string) => (sep === '\\' ? p.toLowerCase() : p);
  if (raicesReales.some((r) => norm(r) === norm(ruta))) return fallo('Elige la carpeta de un proyecto, no la raíz de proyectos.');
  if (!raicesReales.some((r) => dentroDe(norm(r), norm(ruta)))) {
    return fallo(`La carpeta tiene que estar dentro de ${raicesReales.join(' o ')}.`);
  }

  return { ok: true, ruta, errores: [], avisos: buscarSecretos(ruta) };
}
