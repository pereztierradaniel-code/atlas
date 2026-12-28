// Herramientas de Atlas para function calling (motor OpenRouter). Ninguna busca en Internet (P4):
// lo que necesite la red se delega a una planta con `delegar_a_planta`. Única excepción: `tiempo`, que
// consulta Open-Meteo (sin clave) y solo manda coordenadas.
// Cada herramienta declara si se usa sin preguntar o si saca una tarjeta de permiso; los niveles de
// escribir y ejecutar salen de `classifyTool` (permissions.ts), igual que en el motor de Claude.
// La tarjeta dice QUÉ hace y PARA QUÉ: el «motivo» que pasa el modelo va como `description` a describeTool.

import { execFile, spawn } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { AtlasChatMessage } from '@shared/atlas';
import type { OfficeTask, OfficeTaskStatus } from '@shared/oficina';
import type { AppContext } from '../context';
import { buildAtlasSnapshot } from '../atlas';
import { classifyTool, describeTool, realTarget, type PermissionDecision } from '../engine/permissions';
import { resumenOficina, type OfficeLink, type TerminalesLinkMotor } from '../engine/engine';
import type { HerramientaChat } from '../openrouter/cliente';
import { DESCRIPCIONES_LLAMADAS, type LlamadasLink } from '../llamadas/servicio';
import type { TaskStore } from '../oficina/tareas/almacen';
import { DESCRIPCIONES, ejecutarAbrir, ejecutarBuscar, ejecutarEnviar, permisoAbrir, permisoEnviar, type EntornoArchivos } from './herramientas-archivos';

export const MAX_RESULTADO = 6000;
const MAX_NOTA = 20_000;
const MAX_ARCHIVOS_BUSQUEDA = 3000;
const MAX_COINCIDENCIAS = 20;
const TIMEOUT_COMANDO_MS = 60_000;
const ESTADOS: OfficeTaskStatus[] = ['pendiente', 'ejecutando', 'esperando', 'terminada', 'fallida', 'interrumpida', 'cancelada'];

/** Lo que una herramienta necesita del motor en cada llamada. */
export interface EntornoHerramientas extends EntornoArchivos {
  ctx: AppContext;
  office: OfficeLink | null;
  terminales: TerminalesLinkMotor | null;
  tareas: TaskStore | null;
  /** Llamadas a Dani (null sin bot de Atlas). */
  llamadas?: LlamadasLink | null;
  /** Historial completo del chat (para buscar_conversaciones). */
  historial: () => AtlasChatMessage[];
  /** Se activa al pulsar detener: corta lo que esté en marcha (p. ej. un comando). */
  signal?: AbortSignal;
  /** Variables de entorno (ATLAS_APPS, ATLAS_TIEMPO_UBICACION). Por defecto, process.env. */
  env?: Record<string, string | undefined>;
  /** Foto de la web de una terminal al Telegram de Dani (null sin bot de Atlas). */
  captura?: ((p: { terminal?: string; url?: string }) => Promise<string>) | null;
  /** Para probar sin red: fetch de la herramienta tiempo. */
  fetch?: typeof fetch;
  /** Para probar sin lanzar nada: cómo se abre una app (por defecto, `lanzarSinShell`). */
  lanzarApp?: (exe: string, args: string[]) => Promise<void>;
}

export interface HerramientaAtlas {
  nombre: string;
  def: HerramientaChat;
  /**
   * Permiso: null = se usa sin preguntar. Si no, el nivel (ask/deny) y la frase de la tarjeta.
   * `delegar_a_planta` no pasa por aquí: su permiso lo decide el motor tras resolver la planta.
   */
  permiso?: (args: Record<string, unknown>, e: EntornoHerramientas) => (PermissionDecision & { resumen: string }) | null;
  ejecutar: (args: Record<string, unknown>, e: EntornoHerramientas) => Promise<string>;
}

const str = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown, def: number, min: number, max: number): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
};
const recortar = (s: string, max = MAX_RESULTADO) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

function def(nombre: string, descripcion: string, propiedades: Record<string, unknown> = {}, requeridos: string[] = []): HerramientaChat {
  return {
    type: 'function',
    function: { name: nombre, description: descripcion, parameters: { type: 'object', properties: propiedades, required: requeridos, additionalProperties: false } },
  };
}

/**
 * Destino real de una ruta aunque aún no exista: se resuelve el antepasado más cercano que exista
 * (así un enlace simbólico en una carpeta padre no saca la escritura del segundo cerebro).
 */
export function destinoReal(abs: string): string {
  const resto: string[] = [];
  let p = abs;
  for (let i = 0; i < 64; i++) {
    try {
      return join(realpathSync(p), ...resto.reverse());
    } catch {
      const padre = dirname(p);
      if (padre === p) return abs;
      resto.push(basename(p));
      p = padre;
    }
  }
  return abs;
}

/**
 * Ruta dentro del segundo cerebro, o null si sale de él, no existe como relativa válida o toca secretos.
 * Se mira la ruta pedida y su destino real (enlaces simbólicos), igual que el hook del motor Claude.
 */
export function rutaEnCerebro(vault: string, ruta: string): string | null {
  if (!ruta.trim()) return null;
  const base = resolve(vault);
  const abs = resolve(base, ruta);
  const real = destinoReal(abs);
  const baseReal = realTarget(base, base);
  const dentro = (p: string, b: string) => p === b || p.startsWith(b.endsWith(sep) ? b : b + sep);
  if (!dentro(abs, base) || !dentro(real, baseReal)) return null;
  if (classifyTool('Read', { file_path: abs }, (p) => realTarget(p, base)).level === 'deny') return null;
  return abs;
}

/** Archivos .md del cerebro (sin carpetas ocultas ni secretos), con un máximo para no colgarse. */
function archivosMd(dir: string, vault: string, out: string[] = []): string[] {
  let entradas: import('node:fs').Dirent[];
  try {
    entradas = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of entradas) {
    if (out.length >= MAX_ARCHIVOS_BUSQUEDA) break;
    if (d.name.startsWith('.') || d.name === 'node_modules') continue;
    const p = join(dir, d.name);
    if (d.isDirectory()) archivosMd(p, vault, out);
    else if (d.isFile() && d.name.toLowerCase().endsWith('.md') && rutaEnCerebro(vault, p)) out.push(p);
  }
  return out;
}

export function buscarEnCerebro(vault: string, consulta: string, carpeta = ''): string {
  const q = consulta.trim().toLowerCase();
  if (q.length < 2) return 'Escribe al menos dos letras para buscar.';
  const raiz = carpeta ? rutaEnCerebro(vault, carpeta) : resolve(vault);
  if (!raiz) return 'Esa carpeta no está en el segundo cerebro o no se puede leer.';
  const hits: string[] = [];
  for (const f of archivosMd(raiz, vault)) {
    if (hits.length >= MAX_COINCIDENCIAS) break;
    const rel = relative(vault, f).split(sep).join('/');
    let texto: string;
    try {
      if (statSync(f).size > 2_000_000) continue;
      texto = readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    if (rel.toLowerCase().includes(q)) {
      hits.push(`${rel} (nombre)`);
      continue;
    }
    const lineas = texto.split(/\r?\n/);
    const i = lineas.findIndex((l) => l.toLowerCase().includes(q));
    if (i >= 0) hits.push(`${rel}:${i + 1}: ${lineas[i]!.trim().slice(0, 200)}`);
  }
  return hits.length ? hits.join('\n') : `Nada en el segundo cerebro con «${consulta.trim()}».`;
}

function leerNota(vault: string, ruta: string): string {
  const abs = rutaEnCerebro(vault, ruta);
  if (!abs) return 'Esa nota no está en el segundo cerebro o no se puede leer.';
  try {
    const t = readFileSync(abs, 'utf8');
    return t.length > MAX_NOTA ? `${t.slice(0, MAX_NOTA)}\n… (nota recortada)` : t;
  } catch {
    return 'No encuentro esa nota.';
  }
}

/** Resumen de una tarea para el modelo: sin checkpoint ni claves internas. */
export function resumenTarea(t: OfficeTask): Record<string, unknown> {
  return {
    id: t.id,
    planta: t.planta,
    estado: t.estado,
    instruccion: t.instruccion.slice(0, 300),
    resumen: t.resumen,
    nota: t.nota,
    web: t.web,
    error: t.error,
    tokens: t.tokens,
    creada: t.createdAt,
    terminada: t.endedAt,
  };
}

function ejecutarComando(comando: string, cwd: string, signal?: AbortSignal): Promise<string> {
  const [exe, args] = process.platform === 'win32' ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', comando]] : ['sh', ['-c', comando]];
  return new Promise((ok) => {
    execFile(exe as string, args as string[], { cwd, timeout: TIMEOUT_COMANDO_MS, maxBuffer: 1024 * 1024, windowsHide: true, ...(signal ? { signal } : {}) }, (err, stdout, stderr) => {
      const salida = `${stdout ?? ''}${stderr ? `\n${stderr}` : ''}`.trim();
      if (signal?.aborted) ok('Comando detenido por Dani.');
      else if (err && !salida) ok(`Error: ${err.message}`);
      else ok(recortar(salida || '(sin salida)', 4000));
    });
  });
}

/**
 * Frase de la tarjeta para una herramienta del motor OpenRouter (reutiliza las del motor Claude).
 * `motivo` es el «para qué» que da el modelo; se enseña con describeTool como `description`.
 */
function tarjeta(nombreClaude: string, input: Record<string, unknown>, cwd: string, motivo?: unknown): PermissionDecision & { resumen: string } {
  const d = classifyTool(nombreClaude, input, (p) => realTarget(p, cwd));
  const para = str(motivo, 300).trim();
  return { ...d, level: d.level === 'allow' ? 'ask' : d.level, resumen: describeTool(nombreClaude, para ? { ...input, description: para } : input) };
}

const MOTIVO = { type: 'string', description: 'Para qué lo haces, en una frase corta (Dani la ve en la tarjeta de permiso)' };

// --- abrir_app ---

export interface AppPermitida {
  nombre: string;
  exe: string;
  args: string[];
}

/** Apps que Atlas puede abrir en Windows sin configurar nada. Se lanzan sin shell. */
const APPS_WINDOWS: [string, string, ...string[]][] = [
  ['bloc de notas', 'notepad.exe'],
  ['calculadora', 'calc.exe'],
  ['explorador', 'explorer.exe'],
  ['navegador', 'explorer.exe', 'https://www.google.com'],
  ['obsidian', 'explorer.exe', 'obsidian://open'],
  ['configuracion', 'explorer.exe', 'ms-settings:'],
];

const normalizarNombre = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Lista blanca de apps: las de Windows por defecto más ATLAS_APPS, con el formato
 * `nombre=ejecutable|arg1|arg2;otra=...` (p. ej. `spotify=C:\Apps\Spotify.exe;web=explorer.exe|https://x.com`).
 * Un nombre de ATLAS_APPS sustituye al de la lista por defecto. Los nombres van sin tildes y en minúsculas.
 */
export function appsPermitidas(env: Record<string, string | undefined> = process.env, plataforma: string = process.platform): Map<string, AppPermitida> {
  const apps = new Map<string, AppPermitida>();
  if (plataforma === 'win32') for (const [nombre, exe, ...args] of APPS_WINDOWS) apps.set(nombre, { nombre, exe, args });
  for (const entrada of (env.ATLAS_APPS ?? '').split(';')) {
    const i = entrada.indexOf('=');
    if (i <= 0) continue;
    const nombre = normalizarNombre(entrada.slice(0, i));
    const [exe, ...args] = entrada
      .slice(i + 1)
      .split('|')
      .map((s) => s.trim());
    if (nombre && exe) apps.set(nombre, { nombre, exe, args: args.filter(Boolean) });
  }
  return apps;
}

/** Abre un programa sin shell (nada de cmd ni PowerShell), separado de PersonalOS. Falla si no existe. */
export function lanzarSinShell(exe: string, args: string[]): Promise<void> {
  return new Promise((ok, ko) => {
    try {
      const hijo = spawn(exe, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: false });
      hijo.once('error', ko);
      hijo.once('spawn', () => {
        hijo.unref();
        ok();
      });
    } catch (err) {
      ko(err);
    }
  });
}

// --- tiempo (Open-Meteo, sin clave) ---

const TIEMPO_POR_DEFECTO = { nombre: 'Monforte de Lemos', lat: 42.5217, lon: -7.514 };
const TIMEOUT_TIEMPO_MS = 8000;

const CIELO: [number[], string][] = [
  [[0], 'despejado'],
  [[1], 'casi despejado'],
  [[2], 'parcialmente nublado'],
  [[3], 'cubierto'],
  [[45, 48], 'niebla'],
  [[51, 53, 55], 'llovizna'],
  [[56, 57], 'llovizna helada'],
  [[61], 'lluvia débil'],
  [[63], 'lluvia'],
  [[65], 'lluvia fuerte'],
  [[66, 67], 'lluvia helada'],
  [[71, 73, 75, 77], 'nieve'],
  [[80, 81, 82], 'chubascos'],
  [[85, 86], 'chubascos de nieve'],
  [[95], 'tormenta'],
  [[96, 99], 'tormenta con granizo'],
];
const cielo = (codigo: unknown) => CIELO.find(([cs]) => cs.includes(Number(codigo)))?.[1] ?? 'tiempo variable';
const grados = (v: unknown) => `${Math.round(Number(v))} °C`;

class ErrorTiempo extends Error {}

/** fetch con tiempo de espera, que también se corta al pulsar detener. */
async function pedirJson(url: string, f: typeof fetch, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const alDetener = () => ctl.abort();
  signal?.addEventListener('abort', alDetener, { once: true });
  try {
    const r = await f(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new ErrorTiempo(`Open-Meteo respondió con error ${r.status}.`);
    return (await r.json()) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ErrorTiempo) throw err;
    if (signal?.aborted) throw new ErrorTiempo('consulta detenida.');
    if (ctl.signal.aborted) throw new ErrorTiempo(`Open-Meteo no respondió en ${timeoutMs < 1000 ? `${timeoutMs} ms` : `${Math.round(timeoutMs / 1000)} s`}.`);
    throw new ErrorTiempo(`sin conexión con Open-Meteo (${(err as Error).message}).`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', alDetener);
  }
}

/** Ubicación de ATLAS_TIEMPO_UBICACION: «lat,lon», un nombre (se geocodifica) o, si falta, Monforte de Lemos. */
async function ubicacion(env: Record<string, string | undefined>, f: typeof fetch, timeoutMs: number, signal?: AbortSignal) {
  const valor = (env.ATLAS_TIEMPO_UBICACION ?? '').trim();
  if (!valor || normalizarNombre(valor) === normalizarNombre(TIEMPO_POR_DEFECTO.nombre)) return TIEMPO_POR_DEFECTO;
  const coords = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(valor);
  if (coords) return { nombre: valor, lat: Number(coords[1]), lon: Number(coords[2]) };
  const geo = await pedirJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(valor)}&count=1&language=es&format=json`, f, timeoutMs, signal);
  const r = (geo.results as { name?: string; latitude?: number; longitude?: number }[] | undefined)?.[0];
  if (!r || typeof r.latitude !== 'number' || typeof r.longitude !== 'number') throw new ErrorTiempo(`no encuentro la ubicación «${valor}» (revisa ATLAS_TIEMPO_UBICACION).`);
  return { nombre: r.name ?? valor, lat: r.latitude, lon: r.longitude };
}

/** El tiempo de ahora, hoy y mañana en una frase para Atlas. Nunca lanza: los fallos vuelven como texto claro. */
export async function consultarTiempo(o: { env?: Record<string, string | undefined>; fetch?: typeof fetch; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<string> {
  const f = o.fetch ?? globalThis.fetch;
  const timeoutMs = o.timeoutMs ?? TIMEOUT_TIEMPO_MS;
  try {
    const u = await ubicacion(o.env ?? process.env, f, timeoutMs, o.signal);
    const params = new URLSearchParams({
      latitude: String(u.lat),
      longitude: String(u.lon),
      current: 'temperature_2m,weather_code,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: '2',
    });
    const d = await pedirJson(`https://api.open-meteo.com/v1/forecast?${params}`, f, timeoutMs, o.signal);
    const ahora = d.current as Record<string, unknown> | undefined;
    const dia = d.daily as Record<string, unknown[]> | undefined;
    if (!ahora || !dia) throw new ErrorTiempo('Open-Meteo devolvió una respuesta incompleta.');
    const partes = [`${u.nombre}, ahora: ${grados(ahora.temperature_2m)}, ${cielo(ahora.weather_code)}, viento ${Math.round(Number(ahora.wind_speed_10m))} km/h.`];
    ['Hoy', 'Mañana'].forEach((etiqueta, i) => {
      if (dia.temperature_2m_max?.[i] === undefined) return;
      const lluvia = dia.precipitation_probability_max?.[i];
      partes.push(
        `${etiqueta}: ${cielo(dia.weather_code?.[i])}, máx. ${grados(dia.temperature_2m_max[i])}, mín. ${grados(dia.temperature_2m_min?.[i])}${lluvia != null ? `, probabilidad de lluvia ${Math.round(Number(lluvia))} %` : ''}.`,
      );
    });
    return partes.join(' ');
  } catch (err) {
    return `No he podido consultar el tiempo: ${err instanceof ErrorTiempo ? err.message : (err as Error).message}`;
  }
}

export function herramientasAtlas(e: Pick<EntornoHerramientas, 'office' | 'terminales' | 'tareas' | 'captura' | 'llamadas'>): HerramientaAtlas[] {
  const out: HerramientaAtlas[] = [
    {
      nombre: 'hoy',
      def: def('hoy', 'Tareas, eventos y proyectos de Dani para hoy (datos reales del dashboard).'),
      ejecutar: async (_a, { ctx }) => JSON.stringify(buildAtlasSnapshot(ctx)),
    },
    {
      nombre: 'buscar_cerebro',
      def: def(
        'buscar_cerebro',
        'Busca un texto en las notas del segundo cerebro de Dani (Obsidian). Devuelve rutas y la línea que coincide.',
        { consulta: { type: 'string', description: 'Texto a buscar' }, carpeta: { type: 'string', description: 'Carpeta relativa donde buscar (opcional)' } },
        ['consulta'],
      ),
      ejecutar: async (a, { ctx }) => buscarEnCerebro(ctx.config.vaultPath, str(a.consulta, 200), str(a.carpeta, 300)),
    },
    {
      nombre: 'leer_nota',
      def: def('leer_nota', 'Lee una nota del segundo cerebro por su ruta relativa.', { ruta: { type: 'string' } }, ['ruta']),
      ejecutar: async (a, { ctx }) => leerNota(ctx.config.vaultPath, str(a.ruta, 400)),
    },
    {
      nombre: 'buscar_conversaciones',
      def: def('buscar_conversaciones', 'Busca en el historial guardado del chat con Dani.', { consulta: { type: 'string' } }, ['consulta']),
      ejecutar: async (a, { historial }) => {
        const q = str(a.consulta, 200).trim().toLowerCase();
        if (q.length < 2) return 'Escribe al menos dos letras para buscar.';
        const hits = historial()
          .filter((m) => m.from !== 'tool' && m.text.toLowerCase().includes(q))
          .slice(-10)
          .map((m) => `${m.at.slice(0, 16)} ${m.from === 'user' ? 'Dani' : 'Atlas'}: ${m.text.slice(0, 300)}`);
        return hits.length ? hits.join('\n') : 'Nada en las conversaciones guardadas.';
      },
    },
    {
      nombre: 'tiempo',
      def: def('tiempo', 'El tiempo de ahora, hoy y mañana donde vive Dani (Open-Meteo). Úsala para cualquier pregunta sobre el tiempo, la lluvia o la temperatura.'),
      ejecutar: async (_a, { env, fetch: f, signal }) => consultarTiempo({ env, ...(f ? { fetch: f } : {}), ...(signal ? { signal } : {}) }),
    },
    {
      nombre: 'buscar_archivo',
      def: def('buscar_archivo', DESCRIPCIONES.buscar, { nombre: { type: 'string', description: 'Nombre o palabras del nombre' } }, ['nombre']),
      ejecutar: ejecutarBuscar,
    },
    {
      nombre: 'abrir_archivo',
      def: def('abrir_archivo', DESCRIPCIONES.abrir, { archivo: { type: 'string', description: 'Nombre o ruta completa' } }, ['archivo']),
      permiso: permisoAbrir,
      ejecutar: ejecutarAbrir,
    },
    {
      nombre: 'enviar_archivo',
      def: def(
        'enviar_archivo',
        DESCRIPCIONES.enviar,
        {
          archivo: { type: 'string', description: 'Nombre o ruta completa' },
          canal: { type: 'string', enum: ['telegram', 'correo'] },
          para: { type: 'string', description: 'Solo si es para otra persona: su correo' },
        },
        ['archivo', 'canal'],
      ),
      permiso: permisoEnviar,
      ejecutar: ejecutarEnviar,
    },
  ];

  if (e.llamadas) {
    const l = e.llamadas;
    const d = DESCRIPCIONES_LLAMADAS;
    const texto = (description: string) => ({ type: 'string', description });
    out.push(
      {
        nombre: 'llamar_a_dani',
        def: def('llamar_a_dani', d.llamar, {
          motivo: texto(d.motivo),
          hora: texto(d.hora),
          dia: texto(d.dia),
          minutos: { type: 'number', description: d.minutos },
          al_terminar: texto(d.alTerminar),
        }),
        // Los modelos gratuitos mandan a veces campos vacíos o números como texto.
        ejecutar: async (a) =>
          l.programar({ motivo: str(a.motivo, 200), hora: str(a.hora, 5), dia: str(a.dia, 10), al_terminar: str(a.al_terminar, 64), ...(a.minutos ? { minutos: Number(a.minutos) } : {}) }),
      },
      { nombre: 'ver_llamadas', def: def('ver_llamadas', d.ver), ejecutar: async () => l.ver() },
      { nombre: 'cancelar_llamada', def: def('cancelar_llamada', d.cancelar, { id: { type: 'string' } }, ['id']), ejecutar: async (a) => l.cancelar(str(a.id, 20)) },
    );
  }

  if (e.captura) {
    out.push({
      nombre: 'captura_web',
      def: def(
        'captura_web',
        'Manda al Telegram de Dani fotos (ordenador y móvil) de cómo va una web que tiene en marcha en su PC, p. ej. la que hace una terminal. Úsala cuando pida ver cómo va una web o una foto/captura/boceto.',
        {
          terminal: { type: 'string', description: 'Nombre de la terminal (opcional si solo una tiene web)' },
          url: { type: 'string', description: 'Dirección local concreta, p. ej. http://localhost:5173 (opcional)' },
        },
      ),
      ejecutar: async (a, { captura }) => (captura ? captura({ terminal: str(a.terminal, 120), url: str(a.url, 300) }) : 'Las fotos necesitan el bot de Atlas en Telegram.'),
    });
  }

  if (e.office) {
    out.push({
      nombre: 'oficina',
      def: def('oficina', 'Estado de la App Oficina: qué hace cada planta, progreso y si necesita a Dani.'),
      ejecutar: async (_a, { office }) => (office ? resumenOficina(office.state()) : 'La oficina no está conectada.'),
    });
    out.push({
      nombre: 'delegar_a_planta',
      def: def(
        'delegar_a_planta',
        'Delega en una planta de la App Oficina una tarea compleja o que necesite Internet. Tú NO eliges la planta: el servidor la toma del mensaje de Dani. Pasa solo la instrucción, copiada de lo que pidió Dani sin añadir ni cambiar nada.',
        { instruccion: { type: 'string', description: 'Lo que pidió Dani, sin añadir ni cambiar nada' } },
        ['instruccion'],
      ),
      // La ejecuta el motor (necesita el mensaje de Dani y la tarjeta propia).
      ejecutar: async () => 'La delegación la gestiona el motor.',
    });
  }

  if (e.tareas) {
    out.push({
      nombre: 'listar_tareas_oficina',
      def: def(
        'listar_tareas_oficina',
        'Tareas delegadas a la oficina (de la más nueva a la más vieja), con su estado, resumen y nota.',
        { estado: { type: 'string', enum: ESTADOS }, limite: { type: 'number', description: '1-20' } },
      ),
      ejecutar: async (a, { tareas }) => {
        if (!tareas) return 'Las tareas de la oficina no están conectadas.';
        const estado = ESTADOS.includes(a.estado as OfficeTaskStatus) ? [a.estado as OfficeTaskStatus] : undefined;
        const lista = tareas.tareas({ estados: estado, limite: num(a.limite, 10, 1, 20) });
        return lista.length ? JSON.stringify(lista.map(resumenTarea)) : 'No hay tareas en la oficina.';
      },
    });
    out.push({
      nombre: 'resultado_tarea',
      def: def('resultado_tarea', 'Resultado de una tarea de la oficina por su id: estado, resumen, nota y su contenido.', { id: { type: 'string' } }, ['id']),
      ejecutar: async (a, { tareas, ctx }) => {
        if (!tareas) return 'Las tareas de la oficina no están conectadas.';
        const t = tareas.tarea(str(a.id, 64));
        if (!t) return 'No existe ninguna tarea con ese id.';
        const contenido = t.nota ? leerNota(ctx.config.vaultPath, t.nota).slice(0, 4000) : null;
        return recortar(JSON.stringify({ ...resumenTarea(t), contenidoNota: contenido }));
      },
    });
  }

  if (e.terminales) {
    out.push({
      nombre: 'terminales',
      def: def('terminales', 'Estado de la app de terminales: cada terminal (nombre, proveedor, estado, tarea, últimas líneas) y los botones y carpetas para crear una.'),
      ejecutar: async (_a, { terminales }) => (terminales ? terminales.resumen() : 'La app de terminales no está conectada.'),
    });
    out.push({
      nombre: 'encargar_terminal',
      def: def(
        'encargar_terminal',
        'Crea una terminal (accion "crear": boton, carpeta, y opcionales nombre, tarea y texto) o escribe en una (accion "escribir": terminal, texto). Solo si Dani lo pide.',
        {
          accion: { type: 'string', enum: ['crear', 'escribir'] },
          terminal: { type: 'string' },
          boton: { type: 'string' },
          carpeta: { type: 'string' },
          nombre: { type: 'string' },
          tarea: { type: 'string' },
          texto: { type: 'string' },
          motivo: MOTIVO,
        },
        ['accion'],
      ),
      permiso: (a) => ({ ...tarjeta('mcp__atlas__encargar_terminal', a, '.', a.motivo), level: 'ask' }),
      ejecutar: async (a, { terminales }) => {
        if (!terminales) return 'La app de terminales no está conectada.';
        const accion = a.accion === 'escribir' ? 'escribir' : 'crear';
        const opt = (k: string, max: number) => (typeof a[k] === 'string' ? str(a[k], max) : undefined);
        return terminales.encargar({
          accion,
          terminal: opt('terminal', 80),
          boton: opt('boton', 40),
          carpeta: opt('carpeta', 400),
          nombre: opt('nombre', 60),
          tarea: opt('tarea', 64),
          texto: opt('texto', 4000),
        });
      },
    });
  }

  const apps = appsPermitidas();
  if (apps.size) {
    const buscarApp = (a: Record<string, unknown>, env?: Record<string, string | undefined>) => appsPermitidas(env ?? process.env).get(normalizarNombre(str(a.app, 80)));
    out.push({
      nombre: 'abrir_app',
      def: def(
        'abrir_app',
        `Abre en el ordenador de Dani una app de la lista permitida: ${[...apps.keys()].join(', ')}.`,
        { app: { type: 'string', enum: [...apps.keys()] } },
        ['app'],
      ),
      permiso: (a, { env }) => {
        const app = buscarApp(a, env);
        if (!app) return { level: 'deny', reason: `«${str(a.app, 80)}» no está en la lista de apps permitidas (ATLAS_APPS)`, resumen: `Abrir ${str(a.app, 80)}` };
        // De la lista permitida: se abre sin preguntar.
        return null;
      },
      ejecutar: async (a, { env, lanzarApp }) => {
        const app = buscarApp(a, env);
        if (!app) return `«${str(a.app, 80)}» no está en la lista de apps permitidas. Puedo abrir: ${[...appsPermitidas(env ?? process.env).keys()].join(', ')}.`;
        try {
          await (lanzarApp ?? lanzarSinShell)(app.exe, app.args);
          return `He abierto ${app.nombre}.`;
        } catch (err) {
          return `No he podido abrir ${app.nombre}: ${(err as Error).message}`;
        }
      },
    });
  }

  out.push(
    {
      nombre: 'escribir_archivo',
      def: def(
        'escribir_archivo',
        'Crea o sobrescribe un archivo dentro del segundo cerebro (ruta relativa). Pide permiso a Dani.',
        { ruta: { type: 'string' }, contenido: { type: 'string' }, motivo: MOTIVO },
        ['ruta', 'contenido'],
      ),
      permiso: (a, { ctx }) => {
        const ruta = str(a.ruta, 400);
        if (!rutaEnCerebro(ctx.config.vaultPath, ruta)) return { level: 'deny', reason: 'Atlas solo escribe dentro del segundo cerebro y nunca en archivos con secretos', resumen: `Escribir ${ruta}` };
        return tarjeta('Write', { file_path: resolve(ctx.config.vaultPath, ruta) }, ctx.config.vaultPath, a.motivo);
      },
      ejecutar: async (a, { ctx }) => {
        // Se vuelve a comprobar justo antes de escribir (la carpeta pudo cambiar mientras Dani decidía).
        const abs = rutaEnCerebro(ctx.config.vaultPath, str(a.ruta, 400));
        if (!abs) return 'Esa ruta no está dentro del segundo cerebro o no se puede escribir.';
        mkdirSync(dirname(abs), { recursive: true });
        if (!rutaEnCerebro(ctx.config.vaultPath, abs)) return 'Esa ruta no está dentro del segundo cerebro o no se puede escribir.';
        writeFileSync(abs, str(a.contenido, 200_000), 'utf8');
        return `Guardado en ${abs}`;
      },
    },
    {
      nombre: 'ejecutar_comando',
      def: def('ejecutar_comando', 'Ejecuta un comando de PowerShell en la carpeta del segundo cerebro (máx. 60 s). Pide permiso a Dani.', { comando: { type: 'string' }, motivo: MOTIVO }, ['comando']),
      permiso: (a, { ctx }) => tarjeta('PowerShell', { command: str(a.comando, 4000) }, ctx.config.vaultPath, a.motivo),
      ejecutar: async (a, { ctx, signal }) => ejecutarComando(str(a.comando, 4000), ctx.config.vaultPath, signal),
    },
  );
  return out;
}
