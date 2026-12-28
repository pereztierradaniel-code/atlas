// Perfiles de carga (fase 7, paso 4): qué plugins, skills y servidores MCP carga cada terminal.
// Comprobado en este PC (2026-11-13) con la pantalla /mcp de cada CLI, sin mandar mensajes al modelo:
// - Claude: todo cabe en un `--settings '<json>'` en línea (sin archivos temporales y sin secretos: solo nombres).
//   enabledPlugins apaga plugins (y con ellos sus MCP), skillOverrides apaga o resume skills y
//   deniedMcpServers quita servidores por su nombre exacto. ENABLE_CLAUDEAI_MCP_SERVERS=false quita los conectores
//   de claude.ai. NO se usa --strict-mcp-config: quita también los MCP de los plugins (p. ej. la memoria).
// - Codex: `-c mcp_servers.<x>.enabled=false` apaga sus servidores propios. Apagar plugins con -c no se pudo
//   comprobar, así que los plugins de Codex quedan como estén en su configuración.
// - OpenCode: `mcp.<x>.enabled=false` dentro de OPENCODE_CONFIG_CONTENT.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { argumentosCodex, permisosOpencode, reglasClaude } from './secretos';
import {
  MCP_CLAUDE_AI,
  PLUGINS_SIEMPRE,
  plantillaPorId,
  type InventarioCarga,
  type ModoSkill,
  type PerfilCarga,
  type ProviderId,
} from '@shared/terminales';

/** Nombres que se aceptan de plugins, skills y MCP (los conectores de claude.ai llevan espacios). */
const NOMBRE = /^[\w.@:+\- ]{1,100}$/;
/** Los nombres que van dentro de un `-c` de Codex: sin puntos, comillas ni espacios. */
const NOMBRE_TOML = /^[\w-]{1,64}$/;
const MODOS: readonly ModoSkill[] = ['completa', 'solo-nombre', 'apagada'];
const MAX_LISTA = 100;

// ---------- validar lo que manda el cliente ----------

function listaDeNombres(v: unknown, campo: string): string[] | null {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length > MAX_LISTA || !v.every((x) => typeof x === 'string' && NOMBRE.test(x))) {
    throw new Error(`Perfil no válido: ${campo}`);
  }
  return [...new Set(v as string[])];
}

const esModo = (v: unknown): v is ModoSkill => typeof v === 'string' && (MODOS as readonly string[]).includes(v);

/**
 * Convierte lo que manda el cliente (id de plantilla o perfil personalizado) en un perfil seguro.
 * undefined → null (completo). Lanza un error si no es válido.
 */
export function normalizarPerfil(entrada: unknown): PerfilCarga | null {
  if (entrada === undefined || entrada === null) return null;
  if (typeof entrada === 'string') {
    const p = plantillaPorId(entrada);
    if (!p) throw new Error('Ese perfil de carga no existe');
    return { plantilla: p.id, plugins: p.plugins && [...p.plugins], mcp: p.mcp && [...p.mcp], skills: { ...p.skills }, skillsResto: p.skillsResto };
  }
  if (typeof entrada !== 'object' || Array.isArray(entrada)) throw new Error('Perfil no válido');
  const o = entrada as Record<string, unknown>;
  if (o.plantilla !== undefined && o.plantilla !== 'personalizado' && typeof o.plantilla === 'string') {
    // Un objeto que dice ser una plantilla se trata como esa plantilla (no se mezclan campos).
    return normalizarPerfil(o.plantilla);
  }
  const skillsIn = o.skills ?? {};
  if (typeof skillsIn !== 'object' || skillsIn === null || Array.isArray(skillsIn)) throw new Error('Perfil no válido: skills');
  const entradas = Object.entries(skillsIn as Record<string, unknown>);
  if (entradas.length > MAX_LISTA || !entradas.every(([k, v]) => NOMBRE.test(k) && esModo(v))) throw new Error('Perfil no válido: skills');
  const resto = o.skillsResto ?? 'completa';
  if (!esModo(resto)) throw new Error('Perfil no válido: skillsResto');
  return {
    plantilla: 'personalizado',
    plugins: listaDeNombres(o.plugins ?? null, 'plugins'),
    mcp: listaDeNombres(o.mcp ?? null, 'mcp'),
    skills: Object.fromEntries(entradas) as Record<string, ModoSkill>,
    skillsResto: resto,
  };
}

/** Lee el perfil guardado en la base de datos. Si está roto se cae a «mínimo» (nunca a «completo»). */
export function leerPerfilGuardado(txt: string | null): PerfilCarga | null {
  if (!txt) return null;
  try {
    return normalizarPerfil(JSON.parse(txt));
  } catch {
    return normalizarPerfil('minimo');
  }
}

// ---------- inventario de este PC (solo nombres) ----------

export interface FuentesInventario {
  home: string;
  leer: (ruta: string) => string | null;
  carpetas: (ruta: string) => string[];
  existe: (ruta: string) => boolean;
}

export function fuentesReales(home = homedir()): FuentesInventario {
  return {
    home,
    leer: (r) => {
      try {
        return readFileSync(r, 'utf8');
      } catch {
        return null;
      }
    },
    carpetas: (r) => {
      try {
        return readdirSync(r, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
      } catch {
        return [];
      }
    },
    existe: existsSync,
  };
}

function json(txt: string | null): Record<string, unknown> | null {
  if (!txt) return null;
  try {
    const v = JSON.parse(txt.replace(/^\uFEFF/, '')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** JSON con comentarios (opencode.jsonc): quita // y /* *\/ fuera de las cadenas. */
function jsonc(txt: string | null): Record<string, unknown> | null {
  if (!txt) return null;
  const sinComentarios = txt.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, cadena: string | undefined) => cadena ?? '');
  return json(sinComentarios.replace(/,(\s*[}\]])/g, '$1'));
}

const claves = (v: unknown): string[] => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : []);
const igualRuta = (a: string, b: string) => resolve(a).replace(/[\\/]+$/, '').toLowerCase() === resolve(b).replace(/[\\/]+$/, '').toLowerCase();

export function leerInventario(f: FuentesInventario, carpeta?: string): InventarioCarga {
  // Plugins de usuario y, si hay carpeta, los que encienda o apague el proyecto (gana el último).
  const enabled: Record<string, unknown> = {};
  const ajustes = [join(f.home, '.claude', 'settings.json')];
  if (carpeta) ajustes.push(join(carpeta, '.claude', 'settings.json'), join(carpeta, '.claude', 'settings.local.json'));
  for (const r of ajustes) Object.assign(enabled, json(f.leer(r))?.enabledPlugins ?? {});
  const plugins = Object.entries(enabled)
    .filter(([id]) => NOMBRE.test(id))
    .map(([id, v]) => ({ nombre: id.split('@')[0]!, id, activo: v === true }));

  const dirSkills = join(f.home, '.claude', 'skills');
  const skills = f.carpetas(dirSkills).filter((n) => NOMBRE.test(n) && f.existe(join(dirSkills, n, 'SKILL.md')));

  const claudeJson = json(f.leer(join(f.home, '.claude.json')));
  const mcpClaude = [...claves(claudeJson?.mcpServers)];
  if (carpeta) {
    const proyectos = (claudeJson?.projects ?? {}) as Record<string, { mcpServers?: unknown }>;
    for (const [ruta, p] of Object.entries(proyectos)) if (igualRuta(ruta, carpeta)) mcpClaude.push(...claves(p?.mcpServers));
    mcpClaude.push(...claves(json(f.leer(join(carpeta, '.mcp.json')))?.mcpServers));
  }
  mcpClaude.push('claude-in-chrome', MCP_CLAUDE_AI);

  const toml = f.leer(join(f.home, '.codex', 'config.toml')) ?? '';
  // Solo los que se pueden apagar con un -c (nombre sin puntos ni comillas); se admite sangría y comentario final.
  const mcpCodex = [...toml.matchAll(/^\s*\[\s*mcp_servers\.(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))\s*\]\s*(?:#.*)?$/gm)].map((m) => (m[1] ?? m[2] ?? m[3])!);

  const dirOc = join(f.home, '.config', 'opencode');
  const oc = jsonc(f.leer(join(dirOc, 'opencode.json'))) ?? jsonc(f.leer(join(dirOc, 'opencode.jsonc')));
  const mcpOpencode = claves(oc?.mcp);

  const limpia = (l: string[]) => [...new Set(l.filter((n) => NOMBRE.test(n)))];
  return { plugins, skills, mcp: { claude: limpia(mcpClaude), codex: limpia(mcpCodex), opencode: limpia(mcpOpencode) } };
}

// ---------- traducir el perfil a cada CLI ----------

export interface CargaArranque {
  args: string[];
  env: Record<string, string>;
  /** Trozo que se mezcla en OPENCODE_CONFIG_CONTENT. */
  opencode: Record<string, unknown>;
}

const MODO_CLAUDE: Record<Exclude<ModoSkill, 'completa'>, string> = { 'solo-nombre': 'name-only', apagada: 'off' };

export function cargaDelPerfil(proveedor: ProviderId, perfil: PerfilCarga | null, inv: InventarioCarga): CargaArranque {
  const out: CargaArranque = { args: [], env: {}, opencode: {} };
  const mcpPermitidos = perfil?.mcp ? new Set(perfil.mcp) : null;

  switch (proveedor) {
    case 'claude': {
      const settings: Record<string, unknown> = {};
      if (perfil?.plugins) {
        const permitidos = new Set<string>([...perfil.plugins, ...PLUGINS_SIEMPRE]);
        // Valor explícito para todos: así un ajuste del proyecto no vuelve a encender lo que el perfil apaga
        // (--settings va por encima de los ajustes de usuario y de proyecto).
        const valores: Record<string, boolean> = {};
        for (const p of inv.plugins) valores[p.id] = permitidos.has(p.nombre) || permitidos.has(p.id);
        if (Object.keys(valores).length) settings.enabledPlugins = valores;
      }
      const overrides: Record<string, string> = {};
      for (const s of perfil ? inv.skills : []) {
        const modo = Object.hasOwn(perfil!.skills, s) ? perfil!.skills[s]! : perfil!.skillsResto;
        if (modo !== 'completa') overrides[s] = MODO_CLAUDE[modo];
      }
      if (Object.keys(overrides).length) settings.skillOverrides = overrides;
      if (mcpPermitidos) {
        const negados = inv.mcp.claude.filter((n) => n !== MCP_CLAUDE_AI && !mcpPermitidos.has(n));
        if (negados.length) settings.deniedMcpServers = negados.map((serverName) => ({ serverName }));
        if (!mcpPermitidos.has(MCP_CLAUDE_AI)) out.env.ENABLE_CLAUDEAI_MCP_SERVERS = 'false';
      }
      // Siempre: los archivos de secretos no se pueden leer con las herramientas de Claude (ver secretos.ts).
      settings.permissions = { deny: reglasClaude() };
      out.args.push('--settings', JSON.stringify(settings));
      return out;
    }
    case 'codex':
      out.args.push(...argumentosCodex());
      if (mcpPermitidos) {
        for (const n of inv.mcp.codex) if (!mcpPermitidos.has(n) && NOMBRE_TOML.test(n)) out.args.push('-c', `mcp_servers.${n}.enabled=false`);
      }
      return out;
    case 'opencode':
      Object.assign(out.opencode, permisosOpencode());
      if (mcpPermitidos) {
        const apagados = inv.mcp.opencode.filter((n) => !mcpPermitidos.has(n));
        if (apagados.length) out.opencode.mcp = Object.fromEntries(apagados.map((n) => [n, { enabled: false }]));
      }
      return out;
    case 'powershell':
      return out;
  }
}
