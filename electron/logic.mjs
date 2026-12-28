// Logica pura del cascaron de Atlas (sin Electron): se prueba con vitest.

/**
 * Elige la pantalla donde se muestra Atlas.
 * 1) la guardada en los ajustes si sigue conectada; 2) la mayor de las no principales (la tele);
 * 3) la principal.
 * @param {{id:number, bounds:{x:number,y:number,width:number,height:number}}[]} displays
 * @param {number|null} preferredId
 * @param {number} primaryId
 */
export function pickDisplay(displays, preferredId, primaryId) {
  if (preferredId !== null && preferredId !== undefined) {
    const saved = displays.find((d) => d.id === preferredId);
    if (saved) return saved;
  }
  const area = (d) => d.bounds.width * d.bounds.height;
  const others = displays.filter((d) => d.id !== primaryId).sort((a, b) => area(b) - area(a));
  return others[0] ?? displays.find((d) => d.id === primaryId) ?? displays[0] ?? null;
}

/**
 * Detecta si hay un juego en marcha: un proceso instalado en una carpeta de juegos
 * (Steam, Epic, GOG, Riot...) o con un nombre de la lista del usuario.
 * @param {{name:string, path?:string|null}[]} processes
 * @param {string[]} extraNames nombres de proceso (sin .exe) que cuentan como juego
 * @returns {string|null} nombre del proceso detectado
 */
export function detectGame(processes, extraNames = []) {
  const extras = new Set(extraNames.map((n) => n.toLowerCase().replace(/\.exe$/, '')));
  const dirs = ['\\steamapps\\common\\', '\\epic games\\', '\\gog galaxy\\games\\', '\\riot games\\', '\\ubisoft game launcher\\games\\'];
  for (const p of processes) {
    const name = String(p.name ?? '').toLowerCase().replace(/\.exe$/, '');
    if (extras.has(name)) return p.name;
    const path = String(p.path ?? '').toLowerCase();
    if (path && dirs.some((d) => path.includes(d)) && !/(launcher|crashhandler|crashreport|redist|easyanticheat|battleye|unitycrashhandler)/.test(name)) return p.name;
  }
  return null;
}

/** Fusiona ajustes leidos de disco con los valores por defecto, descartando basura. */
export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    displayId: Number.isInteger(r.displayId) ? r.displayId : null,
    // Pantalla de la ventana de la oficina (null = la misma que Atlas).
    officeDisplayId: Number.isInteger(r.officeDisplayId) ? r.officeDisplayId : null,
    gameMode: r.gameMode !== false,
    extraGames: Array.isArray(r.extraGames) ? r.extraGames.filter((s) => typeof s === 'string' && s.length < 80).slice(0, 50) : [],
    // Ventana flotante de la vista previa de Terminales: sitio, pantalla y «siempre encima».
    previewBounds: normalBounds(r.previewBounds),
    previewDisplayId: Number.isInteger(r.previewDisplayId) ? r.previewDisplayId : null,
    previewOnTop: r.previewOnTop === true,
  };
}

/** {x,y,width,height} enteros y con un tamaño mínimo usable; si no, null. */
function normalBounds(b) {
  if (!b || typeof b !== 'object') return null;
  const { x, y, width, height } = b;
  if (![x, y, width, height].every(Number.isInteger) || width < 320 || height < 240) return null;
  return { x, y, width, height };
}

const HOSTS_LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Dirección de la ventana de vista previa para una web local (http al propio PC, con puerto, sin usuario,
 * nunca el puerto del propio Personal OS). null si la web no vale. Misma regla que `src/shared/servidores.ts`.
 * @param {string} origin
 * @param {unknown} url
 */
export function previewUrl(origin, url) {
  if (typeof url !== 'string') return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const puerto = Number(u.port);
  if (u.protocol !== 'http:' || u.username || u.password || !HOSTS_LOCALES.has(u.hostname)) return null;
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535 || String(puerto) === new URL(origin).port) return null;
  return `${origin}/terminales/vista?url=${encodeURIComponent(u.href)}`;
}

const PREVIEW_DEFAULT = { width: 1100, height: 760 };

/** Centra un tamaño en el área útil de una pantalla, recortándolo si no cabe. */
export function centerOnDisplay(size, display) {
  const a = display.workArea ?? display.bounds;
  const width = Math.min(size.width, a.width);
  const height = Math.min(size.height, a.height);
  return { x: a.x + Math.round((a.width - width) / 2), y: a.y + Math.round((a.height - height) / 2), width, height };
}

/** Dónde abrir la ventana: el sitio guardado si cabe entero en esa pantalla; si no, centrada con su tamaño. */
export function previewBoundsFor(saved, display) {
  if (!saved) return centerOnDisplay(PREVIEW_DEFAULT, display);
  const a = display.workArea ?? display.bounds;
  const dentro = saved.x >= a.x && saved.y >= a.y && saved.x + saved.width <= a.x + a.width && saved.y + saved.height <= a.y + a.height;
  return dentro ? { ...saved } : centerOnDisplay(saved, display);
}

/** Quita variantes poco utiles del menu Inicio (desinstaladores, ayudas, notas de version). */
export function isUsefulShortcut(name) {
  return !/(uninstall|desinstal|readme|léeme|leeme|release notes|help|ayuda|documentation|documentaci)/i.test(name);
}

/** Lee `"campo"  "valor"` de un appmanifest de Steam. */
export function parseAcf(text) {
  const field = (k) => new RegExp(`"${k}"\\s+"([^"]*)"`, 'i').exec(text)?.[1] ?? null;
  const appid = field('appid');
  const name = field('name');
  return appid && name ? { appid, name } : null;
}

/** Rutas de las bibliotecas de Steam a partir de libraryfolders.vdf. */
export function parseLibraryFolders(text) {
  return [...text.matchAll(/"path"\s+"([^"]+)"/gi)].map((m) => (m[1] ?? '').replace(/\\\\/g, '\\'));
}

/** Filtro de busqueda: todas las palabras deben aparecer (sin tildes ni mayusculas). */
export function matchesQuery(name, query) {
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const n = norm(name);
  return norm(query).split(/\s+/).filter(Boolean).every((w) => n.includes(w));
}

/**
 * Direccion de la oficina en el servidor; con un piso valido (1-9) se abre directamente en ese piso.
 * @param {string} origin
 * @param {unknown} piso
 */
export function officeUrl(origin, piso) {
  const n = Number(piso);
  return Number.isInteger(n) && n >= 1 && n <= 9 ? `${origin}/oficina?piso=${n}` : `${origin}/oficina`;
}

/**
 * Direccion de la app de terminales en el servidor.
 * @param {string} origin
 */
export function terminalsUrl(origin) {
  return `${origin}/terminales`;
}

/** Ruta del OS para abrir una nota del segundo cerebro: solo rutas relativas, sin «..» ni unidades. null si no vale. */
export function noteUrlPath(nota) {
  const n = typeof nota === 'string' ? nota.trim().replace(/\\/g, '/') : '';
  if (!n || n.length > 400 || n.startsWith('/') || /^[a-z]:/i.test(n) || n.split('/').includes('..')) return null;
  return `/cerebro?nota=${encodeURIComponent(n)}`;
}
