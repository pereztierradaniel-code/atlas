#!/usr/bin/env node
// Hook PostToolUse de Claude Code para la arana del apartado Cerebro de Personal OS.
// Anota en data/vault-activity.jsonl que nota de la boveda se lee, se escribe o se busca:
//   { "ts": ISO, "kind": "read" | "write" | "search", "path": "Memoria/Indice.md", "tool": "Read" }
//
// Entrada: el JSON del hook por stdin (tool_name, tool_input y cwd).
//
// Configuracion: VAULT_PATH y VAULT_EXCLUDE se leen SOLO del .env de este repositorio
// (<PersonalOS>/.env, lineas CLAVE=valor, sin ejecutar nada), nunca del entorno del proceso:
// otros proyectos pueden usar esos nombres. Sin valor: ~/Documents/SegundoCerebro y Copias,
// igual que el servidor.
//
// Salida: siempre <PersonalOS>/data/vault-activity.jsonl. Solo para las pruebas se admite otra
// ruta con PERSONALOS_SPIDER_TEST_OUT, y solo si el archivo se llama vault-activity.jsonl.
//
// Reglas: rapido y tolerante. Nunca falla (sale siempre con codigo 0), no escribe nada en
// stdout y no guarda contenido de las notas, solo la ruta. Comprueba que la ruta esta dentro
// de la boveda antes de tocar el disco. Si el .jsonl pasa de 1 MB se queda con las ultimas
// 500 lineas, pero nunca toca un archivo cuya primera linea no sea un evento valido.
//
// Terminal (Bash y PowerShell): se interpreta el texto del comando, sin ejecutarlo, para saber
// que notas toca. Es aproximado: entiende los comandos habituales, cd, variables sencillas,
// redirecciones y las rutas .md escritas dentro de python o node. Del comando solo sale la ruta.
//
// Configuracion en ~/.claude/settings.json (hooks.PostToolUse):
//   { "matcher": "Read|Edit|Write|MultiEdit|NotebookEdit|Grep|Glob|Bash|PowerShell",
//     "hooks": [{ "type": "command", "command": "node <ruta>/scripts/spider-hook.mjs" }] }

import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_NAME = 'vault-activity.jsonl';
const MAX_BYTES = 1024 * 1024;
const KEEP_LINES = 500;
const MAX_INPUT = 4 * 1024 * 1024;
const MAX_PATH = 500;
const CONTROL = /[\u0000-\u001f\u007f]/;

const KINDS = {
  Read: 'read',
  Edit: 'write',
  Write: 'write',
  MultiEdit: 'write',
  NotebookEdit: 'write',
  Grep: 'search',
  Glob: 'search',
};

/** Lineas CLAVE=valor del .env del repositorio (comillas opcionales). Sin ejecutar nada. */
function readRepoEnv() {
  const vars = {};
  let text = '';
  try {
    text = readFileSync(join(HERE, '..', '.env'), 'utf8');
  } catch {
    return vars;
  }
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m) continue;
    let v = m[2];
    if (/^(["'])(.*)\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    vars[m[1]] = v.trim();
  }
  return vars;
}

/** Ruta real con las mayusculas del disco. Si no existe, la carpeta padre real mas el nombre. */
function canonical(p) {
  try {
    return realpathSync.native(p);
  } catch {
    return join(realpathSync.native(dirname(p)), basename(p));
  }
}

const outside = (rel) => rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);

/** Carpeta oculta, node_modules o excluida de primer nivel (sin distinguir mayusculas). */
function skipDir(name, depth, exclude) {
  const n = name.normalize('NFC').toLowerCase();
  return n.startsWith('.') || n === 'node_modules' || (depth === 0 && exclude.includes(n));
}

/** Eventos a anotar (ninguno si no corresponde). */
function eventsFor(input) {
  const tool = typeof input?.tool_name === 'string' ? input.tool_name : '';
  const cwd = typeof input?.cwd === 'string' && isAbsolute(input.cwd) && !CONTROL.test(input.cwd) ? input.cwd : process.cwd();
  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = input.tool_input?.command;
    return typeof command === 'string' ? shellEvents(command, tool, cwd) : [];
  }
  const kind = Object.hasOwn(KINDS, tool) ? KINDS[tool] : undefined;
  if (!kind) return [];
  const ti = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  let raw = [ti.file_path, ti.path, ti.notebook_path].find((v) => typeof v === 'string' && v.trim());
  // Grep y Glob sin ruta buscan en la carpeta de trabajo.
  if (!raw && kind === 'search' && typeof input.cwd === 'string') raw = input.cwd;
  const path = raw ? vaultPath(kind, raw, cwd, readRepoEnv()) : null;
  return path === null ? [] : [{ ts: new Date().toISOString(), kind, path, tool }];
}

/** Ruta relativa a la boveda de una nota (o carpeta, si es una busqueda); null si no corresponde. */
function vaultPath(kind, raw, cwd, cfg) {
  if (CONTROL.test(raw) || raw.startsWith('\\\\') || raw.startsWith('//')) return null;
  const vault = resolve(cfg.VAULT_PATH || join(homedir(), 'Documents', 'SegundoCerebro'));
  const exclude = (cfg.VAULT_EXCLUDE ? cfg.VAULT_EXCLUDE.split(',') : ['Copias']).map((s) => s.trim().normalize('NFC').toLowerCase()).filter(Boolean);
  const textual = resolve(cwd, raw);
  if (textual.startsWith('\\\\') || textual.startsWith('//')) return null;
  // Primero sobre el texto: una ruta de fuera no llega a tocar el disco ni la red.
  if (outside(relative(vault, textual))) return null;

  let target;
  let realVault;
  try {
    realVault = realpathSync.native(vault);
    target = canonical(textual);
    if (kind === 'search') {
      let file = false;
      try {
        file = statSync(target).isFile();
      } catch {
        file = /\.md$/i.test(target);
      }
      if (file) target = dirname(target);
    }
  } catch {
    return null;
  }

  const rel = relative(realVault, target);
  if (outside(rel)) return null;
  const parts = rel ? rel.split(sep) : [];
  if (kind === 'search') {
    if (parts.some((p, i) => skipDir(p, i, exclude))) return null;
  } else {
    if (!parts.length || !/\.md$/i.test(rel)) return null;
    if (parts.slice(0, -1).some((p, i) => skipDir(p, i, exclude)) || parts.at(-1).startsWith('.')) return null;
  }
  const path = parts.join('/');
  return path.length >= MAX_PATH || CONTROL.test(path) ? null : path;
}

// ---------- Comandos de terminal ----------

const MAX_COMMAND = 64 * 1024;
const MAX_SHELL_EVENTS = 8;
/** Marca de un $ literal (entre comillas simples o escapado): no se expande. */
const DOLLAR = '\u0001';

const set = (s) => new Set(s.split(' '));
const READERS = set('cat head tail less more bat nl wc sort uniq cut awk sed perl diff type gc get-content');
const SEARCHERS = set('grep egrep rg findstr select-string sls ls dir tree find gci get-childitem');
const LISTERS = set('ls dir tree find gci get-childitem');
const WRITERS = set('tee touch set-content sc add-content ac out-file clear-content new-item ni');
const COPIERS = set('cp copy copy-item cpi mv move move-item mi');
const INTERPRETERS = /^(python[\d.]*|py|node)$/;
const CHDIR = set('cd pushd chdir set-location sl push-location');
const PREFIXES = set('do then else if elif while until time command sudo nohup env export ! { }');

/**
 * Parte un comando en ordenes simples. Cada orden: { words: [{ text, quoted }], out: [], in: [],
 * docs: [], piped }. Los cuerpos de los heredoc van a docs: nunca se leen como comandos.
 */
function splitCommand(src, ps) {
  const statements = [];
  let st;
  let text = '';
  let open = false; // hay una palabra a medias (aunque este vacia: "")
  let quoted = false;
  let target = null; // 'out' | 'in': la proxima palabra es el destino de una redireccion
  let pending = []; // heredocs a la espera del salto de linea
  const start = (piped) => {
    st = { words: [], out: [], in: [], docs: [], piped };
    statements.push(st);
  };
  const flush = () => {
    if (open) {
      if (target) st[target].push(text);
      else st.words.push({ text, quoted });
      target = null;
    }
    text = '';
    open = quoted = false;
  };
  const end = (piped = false) => {
    flush();
    target = null;
    start(piped);
  };
  const add = (c) => {
    text += c;
    open = true;
  };
  start(false);

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    if (ps && c === '@' && (next === "'" || next === '"')) {
      const close = src.indexOf(`\n${next}@`, i + 2);
      const stop = close < 0 ? src.length : close;
      add(src.slice(i + 2, stop).replaceAll('$', DOLLAR));
      quoted = true;
      i = stop + 2;
    } else if (c === "'") {
      let stop = src.indexOf("'", i + 1);
      if (stop < 0) stop = src.length;
      add(src.slice(i + 1, stop).replaceAll('$', DOLLAR));
      quoted = true;
      i = stop;
    } else if (c === '"') {
      open = quoted = true;
      for (i++; i < src.length && src[i] !== '"'; i++) {
        const escaped = ps ? src[i] === '`' : src[i] === '\\' && '"\\$`\n'.includes(src[i + 1] ?? ' ');
        if (escaped) i++;
        if (i < src.length) text += escaped && src[i] === '$' ? DOLLAR : src[i];
      }
    } else if (ps ? c === '`' : c === '\\' && next !== undefined && !/[\w.]/.test(next)) {
      i++;
      if (next === '\r' && src[i + 1] === '\n') i++;
      else if (next !== '\n' && next !== undefined) add(next === '$' ? DOLLAR : next);
    } else if (c === '#' && !open) {
      while (i + 1 < src.length && src[i + 1] !== '\n') i++;
    } else if (c === '\n') {
      end();
      for (const doc of pending) {
        const lines = [];
        while (i + 1 < src.length) {
          let eol = src.indexOf('\n', i + 1);
          if (eol < 0) eol = src.length;
          const line = src.slice(i + 1, eol);
          i = eol;
          if (line.trim() === doc.tag) break;
          lines.push(line);
        }
        doc.docs.push(lines.join('\n'));
      }
      pending = [];
    } else if (c === '>') {
      if (/^[\d*&]$/.test(text) && !quoted) {
        text = '';
        open = false;
      }
      flush();
      if (src[i + 1] === '>') i++;
      if (src[i + 1] === '|') i++;
      if (src[i + 1] === '&') i += 2;
      else target = 'out';
    } else if (c === '<' && !ps) {
      flush();
      const doc = /^<<-?[ \t]*(['"]?)\\?([\w-]+)\1/.exec(src.slice(i, i + 100));
      if (src.startsWith('<<<', i)) i += 2;
      else if (doc) {
        pending.push({ tag: doc[2], docs: st.docs });
        i += doc[0].length - 1;
      } else target = 'in';
    } else if (c === '&' && next === '>') {
      flush();
    } else if (c === '|' || c === '&' || c === ';' || c === '(' || c === ')') {
      const piped = c === '|' && next !== '|';
      if (next === c && (c === '|' || c === '&')) i++;
      end(piped);
    } else if (c === ' ' || c === '\t' || c === '\r' || (ps && c === ',')) {
      flush();
    } else add(c);
  }
  flush();
  return statements;
}

/** Notas que toca un comando de terminal. Solo cuentan las que existen al terminar. */
function shellEvents(command, tool, cwd) {
  const ps = tool === 'PowerShell';
  const cfg = readRepoEnv();
  const vars = new Map([['home', homedir()], ['userprofile', homedir()]]);
  const found = new Map(); // ruta -> clase; escribir manda sobre leer
  let dir = cwd;

  const expand = (s) => {
    let v = s.replace(/\$(?:\{(?:env:)?(\w+)\}|(?:env:)?(\w+))/gi, (all, a, b) => vars.get((a ?? b).toLowerCase()) ?? all);
    v = v.replaceAll(DOLLAR, '$');
    if (/^~(?=$|[\\/])/.test(v)) v = homedir() + v.slice(1);
    // /c/Users/... de Git Bash
    return ps ? v : v.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:');
  };
  const note = (kind, raw) => {
    if (!raw || raw.length > MAX_PATH) return false;
    const path = vaultPath(kind, raw, dir, cfg);
    if (path === null) return false;
    const key = kind === 'search' ? `${path}/` : path;
    try {
      statSync(resolve(dir, raw));
    } catch {
      return false;
    }
    if (found.get(key)?.kind !== 'write') found.set(key, { kind, path });
    return true;
  };
  /** Argumento de un comando: nota, carpeta o comodin (que cuenta como mirar la carpeta). */
  const arg = (kind, w) => {
    const raw = expand(w.text);
    const star = raw.search(/[*?]/);
    if (star < 0) return note(kind, raw);
    if (w.quoted && !/[\\/]/.test(raw)) return false;
    return note('search', raw.slice(0, star).replace(/[^\\/]*$/, '') || '.');
  };

  for (const st of splitCommand(command.slice(0, MAX_COMMAND), ps)) {
    const words = st.words;
    // Prefijos y asignaciones: V=ruta, $v = 'ruta', $t = Get-Content ...
    for (;;) {
      const first = words[0];
      if (!first) break;
      if (ps && /^\$\w+$/.test(first.text) && words[1]?.text === '=') {
        words.splice(0, 2);
        if (words.length === 1) vars.set(first.text.slice(1).toLowerCase(), expand(words.shift().text));
        continue;
      }
      const m = (ps ? /^\$(\w+)=(.*)$/s : /^(\w+)=(.*)$/s).exec(first.text);
      if (m) vars.set(m[1].toLowerCase(), expand(m[2]));
      else if (!PREFIXES.has(first.text)) break;
      words.shift();
    }
    const name = words.length ? expand(words[0].text).split(/[\\/]/).at(-1).toLowerCase().replace(/\.exe$/, '') : '';
    const rest = words.slice(1);
    const args = rest.filter((w) => w.quoted || !w.text.startsWith('-'));
    const flag = (re) => rest.some((w) => re.test(w.text));

    if (CHDIR.has(name)) {
      if (args[0]) dir = resolve(dir, expand(args[0].text));
    } else if (READERS.has(name)) {
      const inPlace = (name === 'sed' || name === 'perl') && flag(/^(-[a-z]*i|--in-place)/);
      for (const w of args) arg(inPlace ? 'write' : 'read', w);
    } else if (SEARCHERS.has(name)) {
      const dash = rest.findIndex((w) => w.text.startsWith('-'));
      const paths = name === 'find' && dash >= 0 ? rest.slice(0, dash) : args;
      for (const w of paths) arg('search', w);
      const recursive = name === 'rg' || flag(/^(-[a-zA-Z]*[rR]|--recursive)/);
      const here = LISTERS.has(name) ? paths.length === 0 : recursive && paths.length === 1;
      if (here && !st.piped) note('search', '.');
    } else if (WRITERS.has(name)) {
      // En PowerShell el primer argumento es la ruta y el resto, contenido.
      if (name === 'tee' || name === 'touch') for (const w of args) arg('write', w);
      else args.some((w) => note('write', expand(w.text)));
    } else if (COPIERS.has(name) && args.length >= 2) {
      const to = expand(args.at(-1).text);
      for (const w of args.slice(0, -1)) {
        arg('read', w);
        if (!/\.md$/i.test(to)) note('write', join(to, basename(expand(w.text))));
      }
      note('write', to);
    } else if (INTERPRETERS.test(name)) {
      const code = [...st.docs, ...rest.filter((w) => w.quoted).map((w) => expand(w.text))].join('\n');
      const writes = /(?<!stdout\.)(?<!stderr\.)\bwrite|append_?file|open\([^)]*,\s*['"][wa]/i.test(code);
      for (const m of code.matchAll(/(["'`])([^"'`\n]{1,500}\.md)\1/gi)) note(writes ? 'write' : 'read', expand(m[2].replaceAll('\\\\', '\\')));
    }
    for (const f of st.in) note('read', expand(f));
    for (const f of st.out) note('write', expand(f));
  }

  const ts = new Date().toISOString();
  return [...found.values()].slice(0, MAX_SHELL_EVENTS).map(({ kind, path }) => ({ ts, kind, path, tool }));
}

/** Copia minima de parseActivityLine (src/server/vault-activity.ts): true si es un evento valido. */
function validEvent(line) {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return false;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const { ts, kind, path, tool } = v;
  if (!['read', 'write', 'search'].includes(kind)) return false;
  if (typeof path !== 'string' || path.length >= MAX_PATH || CONTROL.test(path) || path.includes('\\')) return false;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.split('/').includes('..')) return false;
  if (typeof tool !== 'string' || !/^[A-Za-z_]{1,32}$/.test(tool)) return false;
  return typeof ts === 'string' && ts.length <= 40 && !Number.isNaN(Date.parse(ts));
}

/** Primera linea del archivo (como mucho 4 KB). */
function firstLine(file) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(4096);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('utf8');
    const end = text.indexOf('\n');
    return end < 0 ? text : text.slice(0, end);
  } finally {
    closeSync(fd);
  }
}

function outputFile() {
  const test = process.env.PERSONALOS_SPIDER_TEST_OUT?.trim();
  if (test && isAbsolute(test) && basename(test) === OUT_NAME) return resolve(test);
  return join(HERE, '..', 'data', OUT_NAME);
}

function record(events) {
  const file = outputFile();
  mkdirSync(dirname(file), { recursive: true });
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    /* aun no existe */
  }
  // Un archivo que no es nuestro (primera linea que no es un evento) no se toca.
  if (size > 0 && !validEvent(firstLine(file))) return;
  appendFileSync(file, events.map((ev) => JSON.stringify(ev) + '\n').join(''), 'utf8');
  if (statSync(file).size <= MAX_BYTES) return;
  // Recorte: las ultimas 500 lineas a un temporal que sustituye al archivo de una vez.
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-KEEP_LINES);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, lines.join('\n') + '\n', 'utf8');
    renameSync(tmp, file);
  } catch {
    rmSync(tmp, { force: true });
  }
}

function main(text) {
  try {
    const events = eventsFor(JSON.parse(text));
    if (events.length) record(events);
  } catch {
    /* entrada rota o archivo bloqueado: no se anota nada */
  }
  process.exit(0);
}

// Salida de emergencia: si stdin no se cierra, el hook no se queda colgado.
setTimeout(() => process.exit(0), 3000).unref();
process.on('uncaughtException', () => process.exit(0));

let size = 0;
const chunks = [];
process.stdin.on('data', (c) => {
  size += c.length;
  if (size > MAX_INPUT) process.exit(0);
  chunks.push(c);
});
process.stdin.on('end', () => main(Buffer.concat(chunks).toString('utf8')));
process.stdin.on('error', () => process.exit(0));
