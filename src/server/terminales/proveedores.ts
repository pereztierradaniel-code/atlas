// Proveedores de la app de terminales: dónde está cada ejecutable, si está instalado y con qué orden se arranca.
// Solo se arranca lo que sale de la lista cerrada de botones (src/shared/terminales.ts). Nada de argumentos libres.
// Notas del paso 1: ConPTY no arranca los .cmd; Codex se lanza con node.exe (ruta absoluta) + codex.js;
// nunca `--bare` en Claude (rompe el login de la suscripción).

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  esfuerzoValido,
  type Esfuerzo,
  PROVIDERS,
  type InventarioCarga,
  type PerfilCarga,
  botonPorId,
  type ProviderAvailability,
  type ProviderId,
  type QuickButton,
} from '@shared/terminales';
import { cargaDelPerfil } from './perfiles';
import { resolveAtlasBot } from '../telegram/send';

/** Rutas de los ejecutables (se pueden cambiar en pruebas). */
export interface Ejecutables {
  claude: string;
  /** node.exe con el que se lanza codex.js. */
  node: string;
  codexJs: string;
  opencode: string;
  powershell: string;
}

export function ejecutablesPorDefecto(env: NodeJS.ProcessEnv = process.env): Ejecutables {
  const home = homedir();
  const npm = join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm', 'node_modules');
  const windir = env.SystemRoot ?? 'C:\\Windows';
  return {
    claude: join(home, '.local', 'bin', 'claude.exe'),
    node: process.execPath,
    codexJs: join(npm, '@openai', 'codex', 'bin', 'codex.js'),
    opencode: join(npm, '@opencode', 'cli', 'bin', 'opencode.exe'),
    powershell: join(windir, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  };
}

function archivosDe(id: ProviderId, e: Ejecutables): string[] {
  switch (id) {
    case 'claude':
      return [e.claude];
    case 'codex':
      return [e.node, e.codexJs];
    case 'opencode':
      return [e.opencode];
    case 'powershell':
      return [e.powershell];
  }
}

export function disponibilidad(e: Ejecutables, existe: (p: string) => boolean = existsSync): ProviderAvailability[] {
  return PROVIDERS.map((p) => {
    const falta = archivosDe(p.id, e).filter((f) => !existe(f));
    if (falta.length === 0) return { id: p.id, disponible: true };
    return { id: p.id, disponible: false, mensaje: `${p.nombre} no está instalado en este PC. ${p.instalar}` };
  });
}

/** Marcas del entorno que no se heredan: con ellas Claude no guarda la conversación y no se puede reanudar. */
// Las claves de API también se quitan: con ellas Claude cobraría por API en vez de usar la suscripción.
// Los tokens de los bots de Telegram tampoco: una IA en la terminal no debe poder hablar por el bot de Dani.
const ENTORNO_PROHIBIDO = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK_.*|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|TELEGRAM_.*TOKEN)$/i;

/** Entorno limpio para una terminal: sin marcas de Claude Code ni claves de API heredadas (cada CLI usa su login). */
export function entornoLimpio(base: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || ENTORNO_PROHIBIDO.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export interface Arranque {
  archivo: string;
  args: string[];
  env: Record<string, string>;
}

export interface OpcionesArranque {
  /** Id que pone la app (Claude y OpenCode lo aceptan al empezar). */
  sesionCliId?: string;
  /** Reanudar una conversación anterior en vez de empezar una nueva. */
  reanudar?: boolean;
  /** Esfuerzo del modelo (Claude y Codex). null o sin poner = el de la CLI. */
  esfuerzo?: Esfuerzo | null;
  /** Perfil de carga (paso 4). null o sin poner = completo. */
  perfil?: PerfilCarga | null;
  /** Lo que hay instalado (hace falta si hay perfil). */
  inventario?: InventarioCarga;
  /** MCP «equipo» (paso 8): dirección y clave de esta terminal. La clave va solo en una variable de entorno. */
  equipo?: { url: string; clave: string };
  /** Rol de la terminal (solo Claude): instrucciones que se añaden y herramientas que se quitan. */
  rol?: { nombre: string; instrucciones: string; prohibidas: readonly string[]; permitidas: readonly string[] | null };
}

/** Herramientas del MCP «equipo» con el nombre que les da Claude (deben coincidir con equipoMcp.ts; lo comprueba una prueba). */
const HERRAMIENTAS_CLAUDE_EQUIPO = ['estado', 'enviar_mensaje', 'leer_mensajes', 'entregar_resultado'].map((h) => `mcp__equipo__${h}`);

/** Variable de entorno con la clave del MCP «equipo» de la terminal. */
export const VAR_CLAVE_EQUIPO = 'PERSONALOS_EQUIPO_CLAVE';
const URL_EQUIPO = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}\/mcp\/equipo$/;

const INVENTARIO_VACIO: InventarioCarga = { plugins: [], skills: [], mcp: { claude: [], codex: [], opencode: [] } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_OPENCODE = /^[\w-]{1,80}$/;

/**
 * Orden exacta para arrancar un botón. Lanza un error si el botón no existe o el id de sesión no es válido.
 * El perfil de carga (skills, plugins, MCP) añade sus argumentos y variables (ver perfiles.ts).
 */
export function construirArranque(
  botonId: string,
  e: Ejecutables,
  baseEnv: NodeJS.ProcessEnv,
  op: OpcionesArranque = {},
): Arranque {
  const boton: QuickButton | undefined = botonPorId(botonId);
  if (!boton) throw new Error(`Botón de terminal desconocido: ${botonId}`);
  if (op.esfuerzo && !esfuerzoValido(boton.proveedor, op.esfuerzo)) throw new Error('Esfuerzo no válido para esta terminal.');
  const env = entornoLimpio(baseEnv);
  // Con el bot de Atlas, los permisos de esta terminal los manda Personal OS con botones (los ve en
  // pantalla): los hooks del bot antiguo se apartan para no avisar dos veces.
  if (resolveAtlasBot(baseEnv)) env.PERSONALOS_PERMISOS_TELEGRAM = '1';
  const id = op.sesionCliId;
  const carga = cargaDelPerfil(boton.proveedor, op.perfil ?? null, op.inventario ?? INVENTARIO_VACIO);
  Object.assign(env, carga.env);
  const equipo = op.equipo && boton.proveedor !== 'powershell' ? op.equipo : null;
  if (equipo) {
    if (!URL_EQUIPO.test(equipo.url)) throw new Error('Dirección del MCP equipo no válida.');
    env[VAR_CLAVE_EQUIPO] = equipo.clave;
  }

  switch (boton.proveedor) {
    case 'claude': {
      if (id !== undefined && !UUID.test(id)) throw new Error('El id de sesión de Claude debe ser un UUID.');
      const args = ['--permission-mode', 'default', ...carga.args];
      if (op.rol) {
        // Se AÑADE a las instrucciones de Claude Code (--agent las sustituiría).
        args.push('--append-system-prompt', `Tu rol en esta terminal: ${op.rol.nombre}.\n\n${op.rol.instrucciones}`);
        if (op.rol.prohibidas.length) args.push(`--disallowedTools=${op.rol.prohibidas.join(',')}`);
        // --tools solo admite las herramientas propias de Claude Code; las MCP no entran en esa lista.
        if (op.rol.permitidas) args.push(`--tools=${op.rol.permitidas.filter((h) => !h.startsWith('mcp__')).join(',')}`);
      }
      // Se añade a los MCP que ya haya (sin --strict-mcp-config); Claude sustituye ${VAR} en las cabeceras.
      if (equipo) {
        args.push('--mcp-config', JSON.stringify({ mcpServers: { equipo: { type: 'http', url: equipo.url, headers: { Authorization: `Bearer \${${VAR_CLAVE_EQUIPO}}` } } } }));
        // Sin esto Claude pide permiso a Dani en cada mensaje del equipo. Solo las 4 herramientas propias de la app
        // (leen y escriben en su BD, nunca en disco); con «=» para que la opción no se trague el argumento siguiente.
        args.push(`--allowedTools=${HERRAMIENTAS_CLAUDE_EQUIPO.join(',')}`);
      }
      if (boton.modelo) args.push('--model', boton.modelo);
      if (op.esfuerzo) args.push('--effort', op.esfuerzo);
      if (id) args.push(op.reanudar ? '--resume' : '--session-id', id);
      return { archivo: e.claude, args, env };
    }
    case 'codex': {
      if (id !== undefined && !UUID.test(id)) throw new Error('El id de sesión de Codex debe ser un UUID.');
      // Sin comprobar actualizaciones: el aviso «Update now» se come la primera tecla y deja la terminal parada
      // (en la prueba del paso 4 un Enter lanzó `npm install -g`). Las opciones -c van antes del subcomando.
      const args = [e.codexJs, '-c', 'check_for_update_on_startup=false', ...carga.args];
      if (equipo) args.push('-c', `mcp_servers.equipo.url="${equipo.url}"`, '-c', `mcp_servers.equipo.bearer_token_env_var="${VAR_CLAVE_EQUIPO}"`);
      if (op.esfuerzo) args.push('-c', `model_reasoning_effort="${op.esfuerzo}"`);
      if (op.reanudar && id) args.push('resume', id);
      if (boton.modelo) args.push('-m', boton.modelo);
      return { archivo: e.node, args, env };
    }
    case 'opencode': {
      if (id !== undefined && !ID_OPENCODE.test(id)) throw new Error('Id de sesión de OpenCode no válido.');
      // La interfaz interactiva de OpenCode 2.x no admite --model (solo `run`): el modelo va en la
      // config por sesión, junto con lo que apague el perfil de carga.
      // --standalone: servidor propio de la sesión; con el servicio compartido de fondo la config por
      // sesión (modelo y, en el paso 4, perfil) no se aplica (visto en la prueba real del paso 3).
      const args: string[] = ['--standalone'];
      if (id) args.push('--session', id);
      const config: Record<string, unknown> = { ...carga.opencode, ...(boton.modelo ? { model: boton.modelo } : {}) };
      if (equipo) {
        const mcp = (config.mcp ?? {}) as Record<string, unknown>;
        config.mcp = { ...mcp, equipo: { type: 'remote', url: equipo.url, enabled: true, headers: { Authorization: `Bearer {env:${VAR_CLAVE_EQUIPO}}` } } };
      }
      if (Object.keys(config).length) env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
      env.OPENCODE_DISABLE_AUTOUPDATE = '1';
      env.OPENCODE_DISABLE_CLAUDE_CODE_SKILLS = '1';
      return { archivo: e.opencode, args, env };
    }
    case 'powershell':
      return { archivo: e.powershell, args: ['-NoLogo'], env };
  }
}
