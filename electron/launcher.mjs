// Lanzador de Atlas: apps del menu Inicio, juegos de Steam y busqueda de archivos/carpetas.
// El renderizador solo conoce ids; las rutas reales viven aqui, asi no puede abrir rutas arbitrarias.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { isUsefulShortcut, matchesQuery, parseAcf, parseLibraryFolders } from './logic.mjs';

/** @type {Map<string, {kind:'path'|'steam', target:string}>} */
const registry = new Map();
let appsCache = null;

const idOf = (s) => createHash('sha1').update(s).digest('hex').slice(0, 12);

function register(kind, target, label) {
  const id = `${label}:${idOf(target)}`;
  registry.set(id, { kind, target });
  return id;
}

async function walk(dir, depth, onEntry, budget) {
  if (depth < 0 || Date.now() > budget.until || budget.count > budget.max) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (Date.now() > budget.until) return;
    budget.count++;
    const full = join(dir, e.name);
    onEntry(e, full);
    if (e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'AppData', '$RECYCLE.BIN'].includes(e.name)) {
      await walk(full, depth - 1, onEntry, budget);
    }
  }
}

async function scanStartMenu() {
  const roots = [
    join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  const out = new Map();
  for (const root of roots) {
    await walk(root, 3, (e, full) => {
      if (!e.isFile() || extname(e.name).toLowerCase() !== '.lnk') return;
      const name = basename(e.name, '.lnk');
      if (!isUsefulShortcut(name) || out.has(name.toLowerCase())) return;
      out.set(name.toLowerCase(), { id: register('path', full, 'app'), name, kind: 'app' });
    }, { until: Date.now() + 4000, count: 0, max: 20000 });
  }
  return [...out.values()];
}

async function scanSteam() {
  const steam = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'].find((p) => existsSync(p));
  if (!steam) return [];
  const libs = new Set([steam]);
  try {
    for (const p of parseLibraryFolders(await readFile(join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8'))) libs.add(p);
  } catch {
    /* sin bibliotecas extra */
  }
  const games = [];
  for (const lib of libs) {
    let files;
    try {
      files = await readdir(join(lib, 'steamapps'));
    } catch {
      continue;
    }
    for (const f of files.filter((n) => /^appmanifest_\d+\.acf$/.test(n))) {
      try {
        const g = parseAcf(await readFile(join(lib, 'steamapps', f), 'utf8'));
        if (g && !/^(steamworks|steam linux runtime|proton)/i.test(g.name)) games.push({ id: register('steam', g.appid, 'steam'), name: g.name, kind: 'app' });
      } catch {
        /* manifiesto ilegible */
      }
    }
  }
  return games;
}

/** Apps del menu Inicio y juegos de Steam (se calcula una vez y se reutiliza). */
export async function listApps(force = false) {
  if (!appsCache || force) {
    const [menu, steam] = await Promise.all([scanStartMenu(), scanSteam()]);
    appsCache = [...menu, ...steam].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }
  return appsCache;
}

/** Busca apps y, con al menos 2 letras, archivos y carpetas del usuario. Maximo 24 resultados. */
export async function search(query) {
  const q = String(query ?? '').trim().slice(0, 80);
  if (!q) return (await listApps()).slice(0, 12);
  const apps = (await listApps()).filter((a) => matchesQuery(a.name, q)).slice(0, 12);
  if (q.length < 2) return apps;
  const found = [];
  const home = homedir();
  const budget = { until: Date.now() + 1500, count: 0, max: 30000 };
  for (const root of ['Desktop', 'Documents', 'Downloads'].map((d) => join(home, d))) {
    await walk(root, 4, (e, full) => {
      if (found.length >= 12 || !matchesQuery(e.name, q)) return;
      if (e.isDirectory()) found.push({ id: register('path', full, 'dir'), name: e.name, kind: 'carpeta' });
      else if (e.isFile()) found.push({ id: register('path', full, 'file'), name: e.name, kind: 'archivo' });
    }, budget);
  }
  return [...apps, ...found];
}

const iconCache = new Map();
const ICON_CACHE_MAX = 400;

/** Icono pequeño de un juego de Steam (cache de la biblioteca), o null si no lo hay. */
async function steamIconPath(appid) {
  const steam = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'].find((p) => existsSync(p));
  if (!steam || !/^\d+$/.test(appid)) return null;
  const cache = join(steam, 'appcache', 'librarycache');
  const old = join(cache, `${appid}_icon.jpg`);
  if (existsSync(old)) return old;
  // Formato nuevo: carpeta por juego; el icono es el .jpg cuyo nombre es un hash de 40 caracteres.
  try {
    const hit = (await readdir(join(cache, appid))).find((f) => /^[0-9a-f]{40}\.jpg$/i.test(f));
    return hit ? join(cache, appid, hit) : null;
  } catch {
    return null;
  }
}

const IMAGE_EXT = /\.(ico|png|jpe?g|bmp)$/i;
const expandEnv = (p) => String(p ?? '').replace(/%([^%]+)%/g, (m, k) => process.env[k] ?? m).trim();

/**
 * Por orden, de dónde sacar el logo: el icono del acceso directo, el programa al que apunta y el propio acceso.
 * Solo rutas que existen y sin repetir. `link` = resultado de readShortcutLink (null si no es un .lnk).
 */
export function iconSources(file, link, exists = existsSync) {
  const out = [];
  const add = (p) => {
    const q = expandEnv(p);
    if (q && !out.includes(q) && exists(q)) out.push(q);
  };
  if (link) {
    add(link.icon);
    add(link.target);
  }
  add(file);
  return out;
}

/**
 * Primer logo de verdad: los .ico y las imágenes se abren como imagen (getFileIcon daría el icono del tipo de
 * archivo); el resto con el icono que da Windows. Se salta el icono genérico de «archivo» (`generic`).
 */
export async function firstRealIcon(sources, deps, generic) {
  for (const p of sources) {
    try {
      const isImage = IMAGE_EXT.test(p);
      const img = isImage ? deps.createFromPath(p) : await deps.getFileIcon(p, { size: 'large' });
      if (!img || img.isEmpty()) continue;
      const url = (isImage ? img.resize({ width: 64, height: 64, quality: 'best' }) : img).toDataURL();
      if (url && url !== generic) return url;
    } catch {
      /* esa fuente no sirve: la siguiente */
    }
  }
  return null;
}

/** Icono genérico de Windows para un archivo desconocido (se calcula una vez) para poder descartarlo. */
let genericIcon = null;
async function genericOf(deps) {
  if (!genericIcon) {
    genericIcon = (async () => {
      try {
        const f = join(tmpdir(), 'atlas-icono-generico.atlasdesconocido');
        if (!existsSync(f)) writeFileSync(f, '');
        const img = await deps.getFileIcon(f, { size: 'large' });
        return img && !img.isEmpty() ? img.toDataURL() : null;
      } catch {
        return null;
      }
    })();
  }
  return genericIcon;
}

/**
 * Pide logos al extractor de Windows (electron/iconos.ps1) en lotes: las peticiones que llegan juntas (el abanico,
 * los resultados de una búsqueda) van en una sola ejecución. `run(paths)` devuelve { ruta: base64 | null }.
 */
export function iconBatcher(run, waitMs = 60, max = 40) {
  let pending = new Map();
  let timer = null;
  const flush = async () => {
    timer = null;
    const batch = pending;
    pending = new Map();
    const paths = [...batch.keys()];
    for (let i = 0; i < paths.length; i += max) {
      const part = paths.slice(i, i + max);
      let res = {};
      try {
        res = (await run(part)) ?? {};
      } catch {
        res = {};
      }
      for (const path of part) {
        const b64 = res[path];
        const url = typeof b64 === 'string' && b64 ? `data:image/png;base64,${b64}` : null;
        for (const done of batch.get(path) ?? []) done(url);
      }
    }
  };
  return (path) =>
    new Promise((resolve) => {
      pending.set(path, [...(pending.get(path) ?? []), resolve]);
      if (!timer) timer = setTimeout(() => void flush(), waitMs);
    });
}

/** Caché en disco de logos (clave = ruta + fecha de modificación): cada logo se calcula una sola vez. */
function diskCache(dir) {
  const keyOf = (path) => {
    try {
      return createHash('sha1').update(`${path}|${statSync(path).mtimeMs}`).digest('hex');
    } catch {
      return null;
    }
  };
  return {
    get(path) {
      const k = keyOf(path);
      if (!dir || !k) return undefined;
      try {
        const v = readFileSync(join(dir, `${k}.txt`), 'utf8');
        return v === 'null' ? null : v;
      } catch {
        return undefined;
      }
    },
    set(path, url) {
      const k = keyOf(path);
      if (!dir || !k) return;
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${k}.txt`), url ?? 'null');
      } catch {
        /* sin caché en disco: se recalcula la próxima vez */
      }
    },
  };
}

let extractor = null;
let disk = null;

/**
 * Logo real de una app, archivo o carpeta conocidos, como data URL PNG (o null: la interfaz pone un icono de línea).
 * `deps`: runIconScript(paths) (extractor de Windows), cacheDir, y lo de Electron (getFileIcon, createFromPath)
 * como reserva para archivos sueltos.
 */
export async function iconFor(id, deps) {
  const key = String(id);
  if (iconCache.has(key)) return iconCache.get(key);
  const target = registry.get(key);
  if (!target) return null;
  let url = null;
  try {
    if (target.kind === 'steam') {
      const p = await steamIconPath(target.target);
      if (p) url = await firstRealIcon([p], deps, null);
    } else {
      const file = target.target;
      disk ??= diskCache(deps.cacheDir);
      // En disco solo las apps del menú Inicio (un conjunto fijo); los archivos y carpetas de las búsquedas, solo
      // en memoria, para que la carpeta de caché no crezca sin límite.
      const persist = key.startsWith('app:');
      const saved = persist ? disk.get(file) : undefined;
      if (saved !== undefined) url = saved;
      else {
        extractor ??= iconBatcher(deps.runIconScript);
        url = await extractor(file);
        // Reserva para archivos sueltos (.ico, imágenes...); los accesos directos ya los resuelve el extractor.
        if (!url && extname(file).toLowerCase() !== '.lnk') url = await firstRealIcon(iconSources(file, null), deps, await genericOf(deps));
        if (persist) disk.set(file, url);
      }
    }
  } catch {
    url = null;
  }
  if (iconCache.size >= ICON_CACHE_MAX) iconCache.delete(iconCache.keys().next().value);
  iconCache.set(key, url);
  return url;
}

/** Devuelve la accion para un id conocido, o null si el id no viene de una busqueda. */
export function resolve(id) {
  return registry.get(String(id)) ?? null;
}
