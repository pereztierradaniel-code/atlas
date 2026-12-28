// Traductor de eventos: reduce cada mensaje del SDK a lo mínimo que necesita la oficina.
// El mismo formato sirve para grabar una sesión real y para el modo demostración, así que NO guarda
// prompts ni respuestas (pueden llevar datos del grupo): solo nombres de herramientas, ids, la etiqueta
// de rol y unos pocos campos cortos para describir la acción en lenguaje sencillo.

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';

/** Campos de una herramienta que se conservan (recortados). */
export interface ToolInputLite {
  skill?: string;
  description?: string;
  subagent_type?: string;
  /** Rol sacado del prompt del encargo ([oficina:rol=…] o palabras clave). */
  rol?: string;
  query?: string;
  url?: string;
  file_path?: string;
  pattern?: string;
}

export interface ToolUseLite {
  id: string;
  name: string;
  input: ToolInputLite;
}

/** Evento de oficina. `parent` = id del encargo (Agent/Task) dentro del que ocurre; null = el coordinador. */
export type OfficeEvent =
  | { k: 'tools'; parent: string | null; uses: ToolUseLite[] }
  | { k: 'results'; parent: string | null; ids: string[] }
  | { k: 'end'; ok: boolean };

const MAX = 160;
const cut = (v: unknown, n = MAX): string | undefined => (typeof v === 'string' && v ? v.slice(0, n) : undefined);

const ROLE_TAG = /\[oficina:rol=([a-z0-9-]+)\]/i;
const ROLE_WORDS: [RegExp, string][] = [
  [/buscador|oportunidades/i, 'buscador'],
  [/analista de clientes|\bclientes\b/i, 'clientes'],
  [/viabilidad/i, 'viabilidad'],
  [/revisor cr[ií]tico|\bcr[ií]tico\b/i, 'critico'],
  [/coordinador/i, 'coordinador'],
];

/** Rol de un encargo: primero la etiqueta explícita; si no, palabras clave de la descripción. */
export function roleOf(description: string, prompt: string): string | undefined {
  const tag = ROLE_TAG.exec(prompt) ?? ROLE_TAG.exec(description);
  if (tag) return tag[1]!.toLowerCase();
  const head = `${description}\n${prompt.slice(0, 300)}`;
  return ROLE_WORDS.find(([re]) => re.test(head))?.[1];
}

function liteInput(name: string, input: Record<string, unknown>): ToolInputLite {
  const out: ToolInputLite = {
    skill: cut(input.skill, 80),
    description: cut(input.description, 120),
    subagent_type: cut(input.subagent_type, 60),
    query: cut(input.query),
    url: cut(input.url, 300),
    file_path: cut(input.file_path ?? input.path ?? input.notebook_path, 300),
    pattern: cut(input.pattern, 80),
  };
  if (name === 'Agent' || name === 'Task') {
    out.rol = roleOf(String(input.description ?? ''), String(input.prompt ?? ''));
  }
  for (const k of Object.keys(out) as (keyof ToolInputLite)[]) if (out[k] === undefined) delete out[k];
  return out;
}

type Block = { type?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string };

/** Mensaje del SDK → evento de oficina (o null si no interesa). */
export function toOfficeEvent(msg: SDKMessage): OfficeEvent | null {
  const m = msg as unknown as { type: string; subtype?: string; parent_tool_use_id?: string | null; message?: { content?: unknown } };
  if (m.type === 'result') return { k: 'end', ok: m.subtype === 'success' };
  const content = Array.isArray(m.message?.content) ? (m.message!.content as Block[]) : [];
  const parent = m.parent_tool_use_id ?? null;
  if (m.type === 'assistant') {
    const uses = content
      .filter((b) => b.type === 'tool_use' && b.id && b.name)
      .map((b) => ({ id: b.id!, name: b.name!, input: liteInput(b.name!, (b.input ?? {}) as Record<string, unknown>) }));
    return uses.length ? { k: 'tools', parent, uses } : null;
  }
  if (m.type === 'user') {
    const ids = content.filter((b) => b.type === 'tool_result' && b.tool_use_id).map((b) => b.tool_use_id!);
    return ids.length ? { k: 'results', parent, ids } : null;
  }
  return null;
}

/**
 * Versión para guardar en disco: sin texto libre que pueda llevar datos del encargo.
 * Búsquedas sin texto, páginas solo con su dominio y rutas con sus dos últimas partes.
 */
export function forRecording(ev: OfficeEvent): OfficeEvent {
  if (ev.k !== 'tools') return ev;
  return {
    ...ev,
    uses: ev.uses.map((u) => {
      const { query: _q, url, file_path, description, ...rest } = u.input;
      const input: ToolInputLite = { ...rest };
      if (url) input.url = `https://${host(url)}/`;
      if (file_path) input.file_path = file_path.split(/[\\/]/).filter(Boolean).slice(-2).join('/');
      if (description) input.description = description.slice(0, 60);
      return { ...u, input };
    }),
  };
}

function base(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

function host(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return 'una página';
  }
}

/** Acción en lenguaje sencillo. Nunca incluye comandos (podrían llevar secretos). */
export function describeAction(t: ToolUseLite): string {
  const i = t.input;
  switch (t.name) {
    case 'WebSearch':
      return i.query ? `Busca en Internet: «${i.query.slice(0, 80)}»` : 'Busca en Internet';
    case 'WebFetch':
      return i.url ? `Lee la página ${host(i.url)}` : 'Lee una página web';
    case 'Read':
      return i.file_path ? `Lee ${base(i.file_path)}` : 'Lee un archivo';
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return i.file_path ? `Escribe ${base(i.file_path)}` : 'Escribe un archivo';
    case 'Glob':
    case 'Grep':
      return 'Busca en los archivos';
    case 'Bash':
    case 'PowerShell':
      return 'Ejecuta un comando';
    case 'Skill':
      return i.skill ? `Usa la skill ${i.skill}` : 'Usa una skill';
    case 'Agent':
    case 'Task':
      return i.description ? `Encarga: ${i.description}` : 'Encarga un trabajo';
    case 'AskUserQuestion':
      return 'Te hace una pregunta';
    case 'TodoWrite':
      return 'Apunta sus tareas';
    default: {
      const mcp = /^mcp__.+?__(.+)$/.exec(t.name);
      return `Usa ${mcp ? mcp[1]!.replace(/_/g, ' ') : t.name}`;
    }
  }
}
