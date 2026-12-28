// Archivador de la oficina: informes anteriores del piso (parte 5).
// Lee los nombres de `<carpeta del piso>/informes/*.md`, el enlace a la página privada de la cabecera del informe
// y la idea ganadora del `coordinador.json` de su carpeta de trabajo. Nunca devuelve rutas del disco.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { OfficeReport } from '@shared/oficina';
import { carpetasDeProyectos } from '../cerebro-carpetas';
import { CARPETA_NOTAS } from './equipo/coordinador';

const NOMBRE = /^(\d{4}-\d{2}-\d{2}) (.+)\.md$/;
/** Informe suelto en web: `informes/AAAA-MM-DD Nombre.html` (sin barras ni «..»). */
export const ARCHIVO_HTML = /^(\d{4}-\d{2}-\d{2}) ([^/\\]+)\.html$/;
const PREFIJO = /^ideas de negocio\s*[-–·]\s*/i;
/** Solo páginas privadas de claude.ai (lo que publica ideas-negocio). */
const WEB = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]{6,80}/;
const MAX_CABECERA = 4096;
const MAX_JSON = 2 * 1024 * 1024;

/** Primeros bytes de un archivo (la cabecera basta para el enlace de la página). */
function cabecera(file: string): string {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(MAX_CABECERA);
    const n = readSync(fd, buf, 0, MAX_CABECERA, 0);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

interface Coordinador {
  ambito?: unknown;
  tema?: unknown;
  conclusion?: { recomendada?: unknown };
  ideas?: { id?: unknown; nombre?: unknown }[];
}

function leerCoordinador(file: string): Coordinador | null {
  try {
    if (statSync(file).size > MAX_JSON) return null;
    const j = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return j && typeof j === 'object' ? (j as Coordinador) : null;
  } catch {
    return null;
  }
}

const normal = (s: unknown) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

/** Idea recomendada por el coordinador de ese día (si hay varias carpetas ese día, la del mismo ámbito). */
function ganadora(cwd: string, fecha: string, ambito: string): string | null {
  const trabajo = join(cwd, 'trabajo');
  if (!existsSync(trabajo)) return null;
  const candidatos: Coordinador[] = [];
  for (const d of readdirSync(trabajo, { withFileTypes: true })) {
    if (!d.isDirectory() || !d.name.startsWith(`${fecha}-`)) continue;
    const c = leerCoordinador(join(trabajo, d.name, 'coordinador.json'));
    if (c) candidatos.push(c);
  }
  const a = normal(ambito);
  const c = candidatos.length === 1 ? candidatos[0] : candidatos.find((x) => normal(x.ambito) === a || normal(x.tema) === a);
  const id = c?.conclusion?.recomendada;
  if (!c || typeof id !== 'string') return null;
  const nombre = c.ideas?.find((i) => i.id === id)?.nombre;
  return typeof nombre === 'string' && nombre.trim() ? nombre.trim().slice(0, 120) : null;
}

/** Carpeta de una web local: `informes/<carpeta>/index.html` (solo nombres sencillos, nunca rutas). */
export const CARPETA_WEB = /^[\w-][\w.-]{0,119}$/;
const NOTA_CEREBRO = /^(\d{4}-\d{2}-\d{2})-(.+)\.md$/;

export interface OpcionesArchivo {
  /** Id del piso: con él se listan las webs `informes/<carpeta>/index.html` y se enlazan por la oficina. */
  floorId?: string;
  /** Lee también las notas del coordinador en `<cerebro>/Investigaciones/AAAA-MM-DD-slug.md`. */
  notasCerebro?: boolean;
  /** Web (`informes/<carpeta>/index.html`) de una tarea, para enlazar la nota con su documento. */
  webDeTarea?: (tareaId: string) => string | null;
  /** ¿Esta nota es de este piso? (por la tarea de su cabecera; null = nota sin tarea). Por defecto, sí. */
  esDelPiso?: (tareaId: string | null) => boolean;
}

/** «mercado-de-las-patatas» → «Mercado de las patatas». */
function legible(slug: string): string {
  const s = slug.replace(/[-_]+/g, ' ').trim();
  return s ? s[0]!.toUpperCase() + s.slice(1) : slug;
}

/** Campos sencillos de la cabecera YAML que escribe `guardarEntrega` (titulo entre comillas JSON y tarea). */
function frontmatter(texto: string): { titulo: string | null; tarea: string | null } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto);
  if (!m) return { titulo: null, tarea: null };
  const campo = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(m[1]!)?.[1]?.trim() ?? null;
  let titulo = campo('titulo');
  if (titulo?.startsWith('"')) {
    try {
      titulo = JSON.parse(titulo) as string;
    } catch {
      titulo = titulo.replace(/^"|"$/g, '');
    }
  }
  const tarea = campo('tarea');
  return { titulo: titulo?.trim().slice(0, 160) || null, tarea: tarea && /^[\w:-]{1,200}$/.test(tarea) ? tarea : null };
}

const rutaArchivo = (floorId: string, nombre: string) => `/api/oficina/${encodeURIComponent(floorId)}/informes/archivo/${encodeURIComponent(nombre)}`;
const rutaDocumento = (floorId: string, carpeta: string) => `/api/oficina/${encodeURIComponent(floorId)}/informes/html/${encodeURIComponent(carpeta)}`;

/**
 * Informes del piso, del más reciente al más antiguo. `vaultPath` es el segundo cerebro: si tiene una nota con el
 * mismo nombre (en `Investigaciones/` o junto a su proyecto), se enlaza para abrirla en la página Cerebro. Con `opts` también salen
 * las notas del modo coordinador (Investigaciones) y las webs locales de `informes/<carpeta>/index.html`.
 */
export function listarInformes(cwd: string, vaultPath: string, max = 60, opts: OpcionesArchivo = {}): OfficeReport[] {
  const dir = join(cwd, 'informes');
  const out: OfficeReport[] = [];
  // Webs locales del modo coordinador: carpeta → fecha de modificación.
  const webs = new Map<string, string>();
  if (opts.floorId && existsSync(dir)) {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory() || !CARPETA_WEB.test(d.name)) continue;
      try {
        const st = statSync(join(dir, d.name, 'index.html'));
        if (st.isFile()) webs.set(d.name, st.mtime.toLocaleDateString('sv-SE'));
      } catch {
        /* sin index.html: no es una web */
      }
    }
  }
  const usadas = new Set<string>();
  if (opts.notasCerebro) {
    const carpeta = join(vaultPath, ...CARPETA_NOTAS.split('/'));
    const archivos = existsSync(carpeta) ? readdirSync(carpeta, { withFileTypes: true }) : [];
    for (const d of archivos) {
      const m = d.isFile() ? NOTA_CEREBRO.exec(d.name) : null;
      if (!m) continue;
      let cab = '';
      try {
        cab = cabecera(join(carpeta, d.name));
      } catch {
        /* ilegible: solo con el nombre */
      }
      const { titulo, tarea } = frontmatter(cab);
      if (opts.esDelPiso && !opts.esDelPiso(tarea)) continue;
      const web = tarea ? opts.webDeTarea?.(tarea) : null;
      const carpetaWeb = web ? /^informes[\\/]([^\\/]+)[\\/]index\.html$/.exec(web)?.[1] : undefined;
      let documento: string | null = null;
      if (opts.floorId && carpetaWeb && webs.has(carpetaWeb)) {
        usadas.add(carpetaWeb);
        documento = rutaDocumento(opts.floorId, carpetaWeb);
      }
      out.push({
        id: d.name.slice(0, -3),
        fecha: m[1]!,
        ambito: titulo ?? legible(m[2]!),
        ganadora: null,
        web: WEB.exec(cab)?.[0] ?? null,
        nota: `${CARPETA_NOTAS}/${d.name}`,
        documento,
      });
    }
  }
  if (opts.floorId) {
    for (const [carpetaWeb, fecha] of webs) {
      if (usadas.has(carpetaWeb)) continue;
      out.push({ id: `web-${carpetaWeb}`, fecha, ambito: legible(carpetaWeb), ganadora: null, web: null, nota: null, documento: rutaDocumento(opts.floorId, carpetaWeb) });
    }
  }
  if (!existsSync(dir)) return ordenar(out, max);
  const entradas = readdirSync(dir, { withFileTypes: true });
  const nombresMd = new Set(entradas.filter((d) => d.isFile() && NOMBRE.test(d.name)).map((d) => d.name.slice(0, -3)));
  const htmlSueltos = new Set(entradas.filter((d) => d.isFile() && ARCHIVO_HTML.test(d.name)).map((d) => d.name.slice(0, -5)));
  // Webs sueltas sin .md del mismo nombre (p. ej. un informe hecho en el chat del piso): salen solas.
  for (const base of htmlSueltos) {
    if (nombresMd.has(base)) continue;
    const m = ARCHIVO_HTML.exec(`${base}.html`)!;
    out.push({
      id: `html-${base}`,
      fecha: m[1]!,
      ambito: m[2]!.replace(PREFIJO, '').trim() || m[2]!,
      ganadora: null,
      web: null,
      nota: null,
      documento: opts.floorId ? rutaArchivo(opts.floorId, `${base}.html`) : null,
    });
  }
  const notaDe = buscadorDeNotas(vaultPath);
  for (const d of entradas) {
    const m = d.isFile() ? NOMBRE.exec(d.name) : null;
    if (!m) continue;
    const fecha = m[1] ?? '';
    const resto = m[2] ?? '';
    const ambito = resto.replace(PREFIJO, '').trim() || resto;
    let web: string | null = null;
    try {
      web = WEB.exec(cabecera(join(dir, d.name)))?.[0] ?? null;
    } catch {
      /* ilegible: sin enlace */
    }
    out.push({
      id: d.name.slice(0, -3),
      fecha,
      ambito,
      ganadora: ganadora(cwd, fecha, ambito),
      web,
      nota: notaDe(d.name),
      ...(opts.floorId && htmlSueltos.has(d.name.slice(0, -3)) ? { documento: rutaArchivo(opts.floorId, `${d.name.slice(0, -3)}.html`) } : {}),
    });
  }
  return ordenar(out, max);
}

/**
 * Ruta de la nota de un informe: `Investigaciones/` manda; si no, junto a su proyecto (se recorre una sola vez).
 * Con el mismo nombre en dos sitios, la estructura nueva gana a `Proyectos/`; entre dos nuevas, la primera por orden.
 */
function buscadorDeNotas(vaultPath: string): (archivo: string) => string | null {
  let junto: Map<string, string> | null = null;
  return (archivo) => {
    if (existsSync(join(vaultPath, 'Investigaciones', archivo))) return `Investigaciones/${archivo}`;
    if (!junto) {
      junto = new Map();
      for (const c of carpetasDeProyectos(vaultPath)) {
        for (const d of c.entradas) {
          const clave = d.name.toLowerCase();
          if (d.isFile() && NOMBRE.test(d.name) && (junto.get(clave)?.startsWith('Proyectos/') ?? true)) junto.set(clave, `${c.rel}/${d.name}`);
        }
      }
    }
    return junto.get(archivo.toLowerCase()) ?? null;
  };
}

function ordenar(lista: OfficeReport[], max: number): OfficeReport[] {
  return lista.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.ambito.localeCompare(b.ambito)).slice(0, max);
}
