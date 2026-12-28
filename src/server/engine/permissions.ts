// Permisos del motor de Atlas por niveles:
//  - allow: solo lectura, se usa sin preguntar.
//  - ask: cambia cosas (escribir, ejecutar comandos): Atlas pide permiso a Dani en el chat.
//  - deny: nunca (secretos, borrados masivos, git destructivo, herramientas no previstas).
// Lo que no esta en ninguna lista se deniega: es mas seguro olvidarse de permitir que de prohibir.

import { riesgoDeComando } from './comandos';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export type PermissionLevel = 'allow' | 'ask' | 'deny';

export interface PermissionDecision {
  level: PermissionLevel;
  reason?: string;
  /** Delicado: se pregunta a Dani siempre, aunque el piso esté en nivel «todo». */
  critico?: boolean;
}

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite', 'ToolSearch', 'mcp__atlas__hoy', 'mcp__atlas__oficina', 'mcp__atlas__terminales', 'mcp__atlas__buscar_archivo',
  // Llamar a Dani: solo le avisa a él, y solo cuando lo pide.
  'mcp__atlas__llamar_a_dani', 'mcp__atlas__ver_llamadas', 'mcp__atlas__cancelar_llamada']);
// Encargar trabajo a la oficina gasta tokens (una ideas-negocio son 1-2,5 M): siempre se pregunta.
const ASK_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell', 'mcp__atlas__encargar_oficina', 'mcp__atlas__encargar_terminal', 'mcp__atlas__abrir_archivo', 'mcp__atlas__enviar_archivo']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'NotebookEdit', 'Glob', 'Grep']);

// Rutas con secretos: ni leerlas ni tocarlas.
const SECRET_PATH = /(^|[\\/])(\.env(\.[\w-]+)?|\.ssh|\.aws|\.gnupg|id_rsa\w*|id_ed25519\w*|\.credentials\.json|credentials(\.json)?|secrets?(\.\w+)?|[\w-]+\.(pem|key|pfx|p12|kdbx))($|[\\/])/i;

// La propia app por su dirección local: ahí están el saldo y los movimientos, que no deben llegar a un modelo de IA.
const APP_LOCAL = new RegExp(String.raw`(?:localhost|127(?:\.\d+){1,3}|0\.0\.0\.0|\[[\da-f:.]*\]):${Number(process.env.PORT) || 4310}\b`, 'i');
const NO_APP_LOCAL: PermissionDecision = { level: 'deny', reason: 'Personal OS no se lee por su dirección local: ahí hay datos privados' };

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Rutas y patrones que menciona la herramienta (para detectar secretos). */
function pathsOf(input: Record<string, unknown>): string[] {
  return ['file_path', 'path', 'notebook_path', 'pattern'].map((k) => str(input[k])).filter(Boolean);
}

/** Destino real de una ruta (sigue enlaces simbolicos). Si no existe, la propia ruta. */
export function realTarget(p: string, cwd: string): string {
  try {
    return realpathSync(resolve(cwd, p));
  } catch {
    return p;
  }
}

/** Decisión sobre una orden de consola: bloquearla, preguntarla siempre o preguntarla según el nivel. */
function porComando(orden: string): PermissionDecision {
  if (APP_LOCAL.test(orden)) return NO_APP_LOCAL;
  const riesgo = riesgoDeComando(orden);
  if (riesgo === 'prohibido') return { level: 'deny', reason: 'Comando bloqueado: puede borrar o romper algo' };
  return riesgo === 'delicado' ? { level: 'ask', critico: true } : { level: 'ask' };
}

/**
 * `resolvePath` (opcional) da el destino real de cada ruta: asi un enlace con nombre inocente
 * que apunte a un .env tambien se bloquea.
 */
export function classifyTool(name: string, input: Record<string, unknown>, resolvePath?: (p: string) => string): PermissionDecision {
  const paths = FILE_TOOLS.has(name) ? pathsOf(input) : [];
  const all = resolvePath ? [...paths, ...paths.map(resolvePath)] : paths;
  if (all.some((p) => SECRET_PATH.test(p))) {
    return { level: 'deny', reason: 'Atlas no lee ni toca archivos con secretos' };
  }
  if (SHELL_TOOLS.has(name)) {
    return porComando(str(input.command));
  }
  if (name === 'WebFetch' && APP_LOCAL.test(str(input.url))) return NO_APP_LOCAL;
  if (READ_TOOLS.has(name)) return { level: 'allow' };
  if (ASK_TOOLS.has(name)) return { level: 'ask' };
  return { level: 'deny', reason: `La herramienta ${name} no está permitida en Atlas` };
}

// Oficina: herramientas que se usan sin preguntar ademas de las de lectura (lanzar skills y
// subagentes, listas de tareas). Lo demas lo decide Claude Code con los permisos de Dani
// (settings.json) y, si no esta permitido alli, se pregunta en el chat como en la app.
const OFFICE_ALLOW = new Set([...READ_TOOLS, 'Skill', 'Agent', 'Task', 'TaskOutput', 'TodoWrite', 'ToolSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool']);

/**
 * Permisos de un piso de la oficina en modo completo («igual que la app»): secretos y comandos
 * destructivos se bloquean siempre; lectura, skills y subagentes pasan; el resto se pregunta.
 * A diferencia de Atlas, una herramienta desconocida (p. ej. de un plugin) se pregunta, no se deniega.
 */
export function classifyOfficeTool(name: string, input: Record<string, unknown>, resolvePath?: (p: string) => string): PermissionDecision {
  const d = classifyTool(name, input, resolvePath);
  if (d.level === 'deny' && (FILE_TOOLS.has(name) || SHELL_TOOLS.has(name))) return { ...d, reason: d.reason?.replace('Atlas', 'La oficina') };
  if (d.level === 'deny' && name === 'WebFetch') return d;
  if (OFFICE_ALLOW.has(name)) return { level: 'allow' };
  // Herramientas desconocidas (plugins/MCP): no se sabe qué campo es una ruta, así que se mira cualquier
  // texto del input (también anidado) y, si menciona un secreto, se bloquea aunque Dani pulsara Permitir.
  // (Las conocidas ya se revisan arriba; los encargos de subagentes son texto libre y no se miran.)
  const looksLikePath = (v: string) => v.length < 400 && !/[\r\n]/.test(v);
  if (stringsOf(input).some((v) => SECRET_PATH.test(v) || (resolvePath && looksLikePath(v) ? SECRET_PATH.test(resolvePath(v)) : false))) {
    return { level: 'deny', reason: 'La oficina no lee ni toca archivos con secretos' };
  }
  if (stringsOf(input).some((v) => APP_LOCAL.test(v))) return NO_APP_LOCAL;
  // Otras herramientas que ejecutan órdenes (Monitor, plugins): las mismas reglas que la consola.
  if (SHELL_TOOLS.has(name) || typeof input.command === 'string') return porComando(str(input.command));
  return { level: 'ask' };
}

/** Todos los textos de un input, buscando en objetos y listas anidados (con límite de profundidad). */
function stringsOf(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return [value];
  if (depth > 5 || value === null || typeof value !== 'object') return [];
  return Object.values(value as Record<string, unknown>).flatMap((v) => stringsOf(v, depth + 1));
}

function short(s: string, max = 140): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/**
 * Frase de una línea en español para la tarjeta de permiso: QUÉ hace y, si la herramienta lo explica en
 * `input.description` (Bash/PowerShell del SDK, o el «motivo» de las herramientas de Atlas), PARA QUÉ.
 */
export function describeTool(name: string, input: Record<string, unknown>): string {
  const que = queHace(name, input);
  const para = short(str(input.description), 120);
  return para && que !== null ? `${que} — para: ${para}` : (que ?? short(`${name} ${JSON.stringify(input)}`));
}

/** Lo que hace la herramienta, o null si no es una conocida (entonces se enseña su input en bruto). */
function queHace(name: string, input: Record<string, unknown>): string | null {
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return `Ejecutar: ${short(str(input.command))}`;
    case 'Write':
      return `Crear o sobrescribir ${short(str(input.file_path))}`;
    case 'Edit':
    case 'NotebookEdit':
      return `Editar ${short(str(input.file_path) || str(input.notebook_path))}`;
    case 'mcp__atlas__encargar_oficina':
      return `Encargar a la oficina (piso ${short(str(input.piso), 30)}): ${short(str(input.orden))}`;
    case 'mcp__atlas__encargar_terminal': {
      const texto = str(input.texto);
      if (input.accion === 'escribir') return `Escribir en la terminal ${short(str(input.terminal), 40)}: ${short(texto)}`;
      const extra = texto ? ` y escribirle: ${short(texto)}` : '';
      return `Crear una terminal ${short(str(input.boton), 30)} en ${short(str(input.carpeta), 60)}${extra}`;
    }
    // La ruta y el destinatario van enteros: son lo que Dani aprueba.
    case 'mcp__atlas__abrir_archivo':
      return `Abrir ${str(input.archivo)}`;
    case 'mcp__atlas__enviar_archivo': {
      const para = str(input.para);
      return `Enviar ${str(input.archivo)} por ${input.canal === 'correo' ? 'correo' : 'Telegram'}${para ? ` a ${para}` : ''}`;
    }
    case 'mcp__atlas__abrir_app':
      return `Abrir la app ${short(str(input.app), 60)}`;
    default:
      return null;
  }
}
