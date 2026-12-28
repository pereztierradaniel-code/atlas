// Paso 3 de la app de terminales: búfer circular, estados, worktree, id de Codex, gestor de procesos y rutas.
// El gestor se prueba con un pseudoterminal falso (sin procesos reales); git sí es real, en carpetas temporales.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { terminalesRoutes } from '../src/server/routes/terminales';
import { openDatabase, type DB } from '../src/server/db/db';
import { BufferCircular } from '../src/server/terminales/buffer';
import { buscarSesionCodex } from '../src/server/terminales/codex';
import { detectarEstado, SILENCIO_MS, vistaCorta } from '../src/server/terminales/estados';
import { TerminalManager, type Pantalla, type Pty, type Spawner } from '../src/server/terminales/gestor';
import type { Ejecutables } from '../src/server/terminales/proveedores';
import { TerminalStore } from '../src/server/terminales/sesiones';
import { crearWorktree, raizRepo } from '../src/server/terminales/worktree';
import type { TerminalEvent } from '../src/shared/terminales';
import { reglasClaude } from '../src/server/terminales/secretos';

// git real en Windows es lento con toda la suite en paralelo: más margen que los 5 s por defecto.
vi.setConfig({ testTimeout: 30_000 });

const E: Ejecutables = { claude: 'C:\\bin\\claude.exe', node: 'C:\\node\\node.exe', codexJs: 'C:\\npm\\codex.js', opencode: 'C:\\npm\\opencode.exe', powershell: 'C:\\Windows\\powershell.exe' };

// ---------- búfer ----------

describe('búfer circular', () => {
  it('numera los trozos y devuelve los posteriores a un número', () => {
    const b = new BufferCircular();
    expect(b.añadir('a')).toBe(1);
    expect(b.añadir('b')).toBe(2);
    expect(b.añadir('')).toBe(2);
    expect(b.desde(1).trozos).toEqual([{ seq: 2, datos: 'b' }]);
    expect(b.desde(0).trozos).toHaveLength(2);
  });
  it('descarta lo más antiguo al pasar el tope de líneas y lo indica al que pide lo descartado', () => {
    const b = new BufferCircular(3);
    for (let i = 1; i <= 5; i++) b.añadir(`linea ${i}\n`);
    const todo = b.desde(0);
    expect(todo.trozos.map((t) => t.seq)).toEqual([3, 4, 5]);
    expect(todo.recortado).toBe(false);
    expect(b.desde(1).recortado).toBe(true);
    expect(b.desde(2).recortado).toBe(false);
  });
  it('también recorta por caracteres aunque no haya saltos de línea', () => {
    const b = new BufferCircular(5000, 10);
    b.añadir('123456');
    b.añadir('789012');
    expect(b.desde(0).trozos.map((t) => t.seq)).toEqual([2]);
  });
});

// ---------- estados ----------

describe('detección de estados', () => {
  it('reconoce las pantallas de permiso de cada CLI', () => {
    expect(detectarEstado('claude', ['Bash command', '  rm x', 'Do you want to proceed?', '❯ 1. Yes'], 0)).toBe('permiso');
    expect(detectarEstado('claude', ['Do you trust the files in this folder?'], 5000)).toBe('permiso');
    expect(detectarEstado('codex', ['Would you like to run the following command?'], 0)).toBe('permiso');
    expect(detectarEstado('opencode', ['△ Permission required', 'Allow once'], 0)).toBe('permiso');
    expect(detectarEstado('opencode', ['Free limit reached', 'dismiss  subscribe'], 0)).toBe('permiso');
    expect(detectarEstado('opencode', ["You've used today's free messages.", 'Build · Big Pickle'], 5000)).toBe('esperando');
  });
  it('trabajando aunque no pinte nada nuevo; esperando tras un silencio', () => {
    expect(detectarEstado('claude', ['✻ Pensando… (12s · esc to interrupt)'], 60_000)).toBe('activa');
    expect(detectarEstado('claude', ['> '], 100)).toBe('activa');
    expect(detectarEstado('claude', ['> '], SILENCIO_MS)).toBe('esperando');
    expect(detectarEstado('powershell', ['PS C:\\> '], SILENCIO_MS + 1)).toBe('esperando');
  });
  it('un aviso que ya subió fuera de las últimas líneas no cuenta', () => {
    const pantalla = ['Do you want to proceed?', ...Array.from({ length: 20 }, (_, i) => `línea ${i}`)];
    expect(detectarEstado('claude', pantalla, SILENCIO_MS)).toBe('esperando');
  });
  it('la mini vista son las últimas 4 líneas con texto', () => {
    expect(vistaCorta(['a', '', 'b', 'c   ', '', 'd', 'e', '', ''])).toEqual(['b', 'c', 'd', 'e']);
  });
});

// ---------- carpetas temporales ----------

let base: string;
let raiz: string;
let proyecto: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'term-gestor-')));
  raiz = join(base, 'Proyectos');
  proyecto = join(raiz, 'web');
  mkdirSync(proyecto, { recursive: true });
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function repoConCommit(dir: string) {
  git(dir, 'init', '-q');
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'inicio');
}

describe('worktree automático', () => {
  it('fuera de un repo no hay raíz', async () => {
    expect(await raizRepo(proyecto)).toBeNull();
  });
  it('crea un worktree con rama propia junto al repo y mantiene la subcarpeta', async () => {
    repoConCommit(proyecto);
    mkdirSync(join(proyecto, 'src'));
    const repo = (await raizRepo(proyecto))!;
    const d = await crearWorktree(join(proyecto, 'src'), repo, '0f8fad5b-d9cb-469f-a165-70867728950e');
    expect(d.worktree).toBe(join(raiz, '.worktrees', 'web-0f8fad5b'));
    expect(d.cwd).toBe(join(raiz, '.worktrees', 'web-0f8fad5b', 'src'));
    expect(existsSync(d.worktree!)).toBe(true);
    expect(git(proyecto, 'branch', '--list', 'terminal/*')).toContain('terminal/web-0f8fad5b');
  });
  it('si el repo no tiene commits, sigue en la misma carpeta con un aviso', async () => {
    git(proyecto, 'init', '-q');
    const d = await crearWorktree(proyecto, (await raizRepo(proyecto))!, 'abc');
    expect(d).toMatchObject({ cwd: proyecto, worktree: null });
    expect(d.aviso).toMatch(/worktree/);
  });
});

describe('id de sesión de Codex', () => {
  const UUID_A = '01a1d46c-dffb-7c82-987f-0eafa4d8a5a4';
  const UUID_B = '02b2d46c-dffb-7c82-987f-0eafa4d8a5a4';
  it('encuentra la sesión nueva de la misma carpeta y salta las reclamadas o de otra carpeta', () => {
    const hoy = new Date();
    const dir = join(base, 'sessions', String(hoy.getFullYear()), String(hoy.getMonth() + 1).padStart(2, '0'), String(hoy.getDate()).padStart(2, '0'));
    mkdirSync(dir, { recursive: true });
    const meta = (cwd: string, id: string) => JSON.stringify({ type: 'session_meta', payload: { id, cwd, base_instructions: { text: 'x'.repeat(100) } } }) + '\n{"otra":1}\n';
    writeFileSync(join(dir, `rollout-2026-11-13T11-21-09-${UUID_A}.jsonl`), meta(proyecto, UUID_A));
    writeFileSync(join(dir, `rollout-2026-11-13T11-22-09-${UUID_B}.jsonl`), meta(join(raiz, 'otra'), UUID_B));
    const desde = Date.now() - 60_000;
    expect(buscarSesionCodex(join(base, 'sessions'), proyecto.toUpperCase(), desde, new Set())).toBe(UUID_A);
    expect(buscarSesionCodex(join(base, 'sessions'), proyecto, desde, new Set([UUID_A]))).toBeNull();
    expect(buscarSesionCodex(join(base, 'sessions'), proyecto, Date.now() + 60_000, new Set())).toBeNull();
  });
});

// ---------- gestor con pseudoterminal falso ----------

class PtyFalso implements Pty {
  static siguientePid = 1000;
  readonly pid = PtyFalso.siguientePid++;
  escrito: string[] = [];
  medidas: [number, number][] = [];
  muerto = false;
  private datos?: (d: string) => void;
  private salida?: (e: { exitCode: number }) => void;
  constructor(readonly archivo: string, readonly args: string[], readonly cwd: string, readonly env?: Record<string, string>) {}
  onData(fn: (d: string) => void) {
    this.datos = fn;
  }
  onExit(fn: (e: { exitCode: number }) => void) {
    this.salida = fn;
  }
  write(d: string) {
    this.escrito.push(d);
  }
  resize(c: number, r: number) {
    this.medidas.push([c, r]);
  }
  kill() {
    this.muerto = true;
    queueMicrotask(() => this.salida?.({ exitCode: -1073741510 }));
  }
  pinta(d: string) {
    this.datos?.(d);
  }
  sale(codigo: number) {
    this.salida?.({ exitCode: codigo });
  }
}

const pantallaFalsa = (): Pantalla => {
  let texto = '';
  return {
    escribir: (d) => (texto += d),
    redimensionar: () => undefined,
    lineas: () => texto.replace(/\r/g, '').split('\n'),
    cerrar: () => undefined,
  };
};

let db: DB;
let store: TerminalStore;
let ptys: PtyFalso[];
let matados: number[];
let reloj: number;
let eventos: TerminalEvent[];

function nuevoGestor(extra: Partial<ConstructorParameters<typeof TerminalManager>[0]> = {}) {
  const spawn: Spawner = (archivo, args, op) => {
    const p = new PtyFalso(archivo, args, op.cwd, op.env);
    ptys.push(p);
    return p;
  };
  const g = new TerminalManager({
    store,
    raices: [raiz],
    ejecutables: E,
    env: { PATH: 'x', CLAUDECODE: '1' },
    spawn,
    pantalla: pantallaFalsa,
    matar: async (pid) => {
      matados.push(pid);
    },
    matarSync: (pids) => matados.push(...[pids].flat()),
    carpetaCodex: join(base, 'sin-codex'),
    existe: () => true,
    ahora: () => reloj,
    intervalo: 0,
    ...extra,
  });
  g.on((ev) => eventos.push(ev));
  return g;
}

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new TerminalStore(db);
  ptys = [];
  matados = [];
  reloj = 1_000_000;
  eventos = [];
});
afterEach(() => db.close());

describe('gestor de procesos', () => {
  it('crea una PowerShell, guarda su salida en memoria y pasa la entrada al proceso', async () => {
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'powershell', carpeta: proyecto, nombre: 'Consola' });
    expect(ptys[0]!.archivo).toBe(E.powershell);
    expect(ptys[0]!.cwd).toBe(proyecto);
    expect(s.estado).toBe('iniciando');
    ptys[0]!.pinta('PS> hola\r\n');
    expect(g.leerSalida(s.id).trozos).toEqual([{ seq: 1, datos: 'PS> hola\r\n' }]);
    expect(eventos.some((e) => e.tipo === 'salida' && e.seq === 1)).toBe(true);
    g.escribir(s.id, 'dir\r');
    g.detener(s.id);
    expect(ptys[0]!.escrito).toEqual(['dir\r', '\x03']);
    g.redimensionar(s.id, 100, 40);
    expect(ptys[0]!.medidas).toEqual([[100, 40]]);
    expect(store.obtener(s.id)).toMatchObject({ cols: 100, rows: 40 });
  });

  it('pasa de iniciando a activa al pintar, a esperando tras el silencio y a permiso con la pantalla de permiso', async () => {
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    g.revisar();
    expect(store.obtener(s.id)!.estado).toBe('iniciando');
    ptys[0]!.pinta('Bienvenido\n> ');
    g.revisar();
    expect(store.obtener(s.id)!.estado).toBe('activa');
    reloj += SILENCIO_MS;
    g.revisar();
    expect(store.obtener(s.id)!.estado).toBe('esperando');
    ptys[0]!.pinta('\nDo you want to proceed?\n❯ 1. Yes');
    g.revisar();
    expect(store.obtener(s.id)!.estado).toBe('permiso');
    expect(g.state().sesiones[0]!.vista.at(-1)).toBe('❯ 1. Yes');
  });

  it('recuerda las webs locales que saca la terminal (vista previa) y avisa una sola vez', async () => {
    const g = nuevoGestor();
    const vistos: TerminalEvent[] = [];
    g.on((e) => vistos.push(e));
    const s = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    ptys[0]!.pinta('  Local:   http://localhost:5173/\n  Ojo: http://localhost:4310 y https://example.com\n');
    g.revisar();
    g.revisar();
    expect(g.state().sesiones[0]!.servidores).toEqual(['http://localhost:5173/']);
    expect(vistos.filter((e) => e.tipo === 'servidores')).toHaveLength(1);
    expect(g.resumen(store.obtener(s.id)!).servidores).toEqual(['http://localhost:5173/']);
  });

  it('Claude arranca con un id propio y en modo normal de permisos; al reanudar usa --resume con el mismo id', async () => {
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'claude-opus', carpeta: proyecto });
    const args = ptys[0]!.args;
    expect(args).toEqual(['--permission-mode', 'default', '--settings', JSON.stringify({ permissions: { deny: reglasClaude() } }), '--model', 'claude-opus-5-6', '--session-id', s.cliSessionId]);
    ptys[0]!.sale(0);
    expect(store.obtener(s.id)!.estado).toBe('completada');
    await g.reanudar(s.id);
    expect(ptys[1]!.args.slice(-2)).toEqual(['--resume', s.cliSessionId]);
    expect(g.estaViva(s.id)).toBe(true);
  });

  it('guarda el perfil de carga, lo aplica al arrancar y lo vuelve a aplicar al reanudar', async () => {
    const pedidas: string[] = [];
    const inventario = (carpeta: string) => {
      pedidas.push(carpeta);
      return { plugins: [{ nombre: 'claude-mem', id: 'claude-mem@x', activo: true }], skills: ['graphify'], mcp: { claude: ['obsidian', 'claude.ai'], codex: [], opencode: [] } };
    };
    const g = nuevoGestor({ inventario });
    const s = await g.crear({ botonId: 'claude-haiku', carpeta: proyecto, perfil: 'minimo' });
    expect(s.perfil).toMatchObject({ plantilla: 'minimo', plugins: [], mcp: [] });
    const args = ptys[0]!.args;
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!)).toEqual({
      enabledPlugins: { 'claude-mem@x': false },
      skillOverrides: { graphify: 'off' },
      deniedMcpServers: [{ serverName: 'obsidian' }],
      permissions: { deny: reglasClaude() },
    });
    expect(ptys[0]!.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false');
    ptys[0]!.sale(0);
    await g.reanudar(s.id);
    expect(ptys[1]!.args).toContain('--settings');
    expect(pedidas).toEqual([proyecto, proyecto]);
  });

  it('sin perfil no lee el inventario; un perfil raro se rechaza sin crear la sesión; PowerShell no guarda perfil', async () => {
    const inventario = () => {
      throw new Error('no debería leerse');
    };
    const g = nuevoGestor({ inventario });
    await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    // Sin perfil no se lee el inventario, pero el bloqueo de secretos va siempre.
    const ajustes = JSON.parse(ptys[0]!.args[ptys[0]!.args.indexOf('--settings') + 1]!);
    expect(ajustes).toEqual({ permissions: { deny: reglasClaude() } });
    await expect(g.crear({ botonId: 'claude-sonnet', carpeta: proyecto, perfil: 'todo-fuera' as never })).rejects.toMatchObject({ status: 400 });
    await expect(g.crear({ botonId: 'powershell', carpeta: proyecto, esfuerzo: 'high' })).rejects.toMatchObject({ status: 400 });
    expect(store.listar()).toHaveLength(1);
    const ps = await g.crear({ botonId: 'powershell', carpeta: proyecto, perfil: 'minimo' });
    expect(ps.perfil).toBeNull();
  });

  it('código de salida distinto de 0 = fallida; PowerShell no se reanuda', async () => {
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'powershell', carpeta: proyecto });
    ptys[0]!.sale(1);
    expect(store.obtener(s.id)).toMatchObject({ estado: 'fallida', exitCode: 1 });
    await expect(g.reanudar(s.id)).rejects.toThrow(/PowerShell/);
  });

  it('terminar mata el árbol de procesos y queda detenida; después se puede quitar de la lista', async () => {
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'powershell', carpeta: proyecto });
    expect(() => g.borrar(s.id)).toThrow(/Termina/);
    const fin = await g.terminar(s.id);
    expect(matados).toEqual([ptys[0]!.pid]);
    expect(ptys[0]!.muerto).toBe(true);
    expect(fin.estado).toBe('detenida');
    expect(g.estaViva(s.id)).toBe(false);
    expect(() => g.escribir(s.id, 'x')).toThrow(/no está en marcha/);
    g.borrar(s.id);
    expect(store.obtener(s.id)).toBeNull();
    expect(eventos.at(-1)).toEqual({ tipo: 'cerrada', sesionId: s.id });
  });

  it('pide aceptar los archivos que parecen secretos antes de arrancar', async () => {
    writeFileSync(join(proyecto, '.env'), 'X=1');
    const g = nuevoGestor();
    await expect(g.crear({ botonId: 'powershell', carpeta: proyecto })).rejects.toMatchObject({ status: 409, details: { avisos: ['.env'] } });
    expect(ptys).toHaveLength(0);
    await g.crear({ botonId: 'powershell', carpeta: proyecto, aceptarAvisos: true });
    expect(ptys).toHaveLength(1);
  });

  it('rechaza carpetas fuera de la raíz, botones desconocidos y proveedores no instalados', async () => {
    const g = nuevoGestor({ existe: (p) => p !== E.opencode });
    await expect(g.crear({ botonId: 'powershell', carpeta: base })).rejects.toMatchObject({ status: 400 });
    await expect(g.crear({ botonId: 'inventado', carpeta: proyecto })).rejects.toMatchObject({ status: 400 });
    await expect(g.crear({ botonId: 'oc-deepseek', carpeta: proyecto })).rejects.toMatchObject({ status: 503 });
  });

  it('si el proceso no arranca, queda fallida con el motivo en la salida', async () => {
    const g = nuevoGestor({
      spawn: () => {
        throw new Error('File not found');
      },
    });
    const s = await g.crear({ botonId: 'powershell', carpeta: proyecto });
    expect(s.estado).toBe('fallida');
    expect(g.leerSalida(s.id).trozos[0]!.datos).toMatch(/No se pudo arrancar la terminal: File not found/);
  });

  it('la segunda terminal con agente en el mismo repo trabaja en un worktree propio', async () => {
    repoConCommit(proyecto);
    const g = nuevoGestor();
    const a = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    const ps = await g.crear({ botonId: 'powershell', carpeta: proyecto });
    const b = await g.crear({ botonId: 'oc-deepseek', carpeta: proyecto });
    expect(store.obtener(a.id)!.worktree).toBeNull();
    expect(store.obtener(ps.id)!.worktree).toBeNull();
    const wt = store.obtener(b.id)!.worktree!;
    expect(wt).toMatch(/[\\/]\.worktrees[\\/]web-/);
    expect(ptys[2]!.cwd).toBe(wt);
    expect(existsSync(wt)).toBe(true);
  });

  const conRol = () => {
    mkdirSync(join(proyecto, '.claude', 'agents'), { recursive: true });
    writeFileSync(join(proyecto, '.claude', 'agents', 'revisor.md'), '---\nname: revisor\ndescription: Revisa.\ndisallowedTools: Write, Edit\n---\n\nRevisa todo.\n');
  };

  it('guarda el rol, le pone su nombre, lo aplica al arrancar y al reanudar', async () => {
    conRol();
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto, rol: 'revisor' });
    expect(s).toMatchObject({ rol: 'revisor', nombre: 'revisor' });
    expect(ptys[0]!.args).toContain('--disallowedTools=Write,Edit');
    ptys[0]!.sale(0);
    await g.reanudar(s.id);
    expect(ptys[1]!.args).toContain('--append-system-prompt');
  });

  it('una terminal con rol trabaja en la misma carpeta; sin rol sigue yendo a un worktree', async () => {
    repoConCommit(proyecto);
    conRol();
    const g = nuevoGestor();
    await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    const b = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto, rol: 'revisor' });
    const c = await g.crear({ botonId: 'claude-haiku', carpeta: proyecto });
    expect(store.obtener(b.id)!.worktree).toBeNull();
    expect(ptys[1]!.cwd).toBe(proyecto);
    expect(store.obtener(c.id)!.worktree).not.toBeNull();
  });

  it('un rol que no existe o en otra CLI se rechaza sin crear la sesión', async () => {
    conRol();
    const g = nuevoGestor();
    await expect(g.crear({ botonId: 'claude-sonnet', carpeta: proyecto, rol: 'nadie' })).rejects.toMatchObject({ status: 400 });
    await expect(g.crear({ botonId: 'codex', carpeta: proyecto, rol: 'revisor' })).rejects.toMatchObject({ status: 400 });
    expect(store.listar()).toHaveLength(0);
  });

  it('reanudar nunca afloja los bloqueos con los que nació ni cambia a la ficha suplente', async () => {
    conRol();
    const fija = join(proyecto, '.claude', 'agents', 'revisor.md');
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto, rol: 'revisor' });
    ptys[0]!.sale(0);
    writeFileSync(fija, '---\nname: revisor\ndescription: Revisa.\n---\n\nYa escribo.\n');
    await g.reanudar(s.id);
    expect(ptys[1]!.args).toContain('--disallowedTools=Write,Edit');
    ptys[1]!.sale(0);
    mkdirSync(join(proyecto, '.claude', 'agentes-suplentes'), { recursive: true });
    writeFileSync(join(proyecto, '.claude', 'agentes-suplentes', 'revisor.md'), '---\ndescription: Otro.\n---\nNormas.\n');
    rmSync(fija);
    await g.reanudar(s.id);
    expect(ptys).toHaveLength(2);
    expect(store.obtener(s.id)!.estado).toBe('fallida');
  });

  it('si la ficha desaparece, reanudar no arranca sin el rol', async () => {
    conRol();
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto, rol: 'revisor' });
    ptys[0]!.sale(0);
    rmSync(join(proyecto, '.claude', 'agents', 'revisor.md'));
    await g.reanudar(s.id);
    expect(ptys).toHaveLength(1);
    expect(store.obtener(s.id)!.estado).toBe('fallida');
    expect(g.leerSalida(s.id).trozos.at(-1)!.datos).toMatch(/rol/);
  });

  it('no pasa de 12 terminales vivas', async () => {
    const g = nuevoGestor();
    for (let i = 0; i < 12; i++) await g.crear({ botonId: 'powershell', carpeta: proyecto });
    await expect(g.crear({ botonId: 'powershell', carpeta: proyecto })).rejects.toMatchObject({ status: 409 });
  });

  it('al cerrar la app mata todos los árboles y las deja perdidas; al volver a abrir siguen perdidas', async () => {
    const g = nuevoGestor();
    const a = await g.crear({ botonId: 'claude-haiku', carpeta: proyecto });
    const b = await g.crear({ botonId: 'powershell', carpeta: proyecto });
    g.cerrarTodo();
    expect(matados.sort()).toEqual([ptys[0]!.pid, ptys[1]!.pid].sort());
    expect(store.obtener(a.id)!.estado).toBe('perdida');
    expect(store.obtener(b.id)!.estado).toBe('perdida');
    await expect(g.crear({ botonId: 'powershell', carpeta: proyecto })).rejects.toMatchObject({ status: 503 });
    const otro = nuevoGestor();
    expect(otro.estaViva(a.id)).toBe(false);
    expect(store.obtener(a.id)!.estado).toBe('perdida');
  });

  it('dos «reanudar» a la vez arrancan un solo proceso', async () => {
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    ptys[0]!.sale(0);
    await Promise.allSettled([g.reanudar(s.id), g.reanudar(s.id)]);
    expect(ptys).toHaveLength(2);
    expect(g.estaViva(s.id)).toBe(true);
  });

  it('dos agentes creados a la vez en el mismo repo: el segundo va a un worktree', async () => {
    repoConCommit(proyecto);
    const g = nuevoGestor();
    const [a, b] = await Promise.all([g.crear({ botonId: 'claude-sonnet', carpeta: proyecto }), g.crear({ botonId: 'claude-haiku', carpeta: proyecto })]);
    expect([store.obtener(a.id)!.worktree, store.obtener(b.id)!.worktree].filter(Boolean)).toHaveLength(1);
  });

  it('si se pulsa Terminar mientras se prepara el arranque, no arranca ningún proceso', async () => {
    let soltar!: () => void;
    const g = nuevoGestor({
      git: async (args) => {
        await new Promise<void>((r) => (soltar = r));
        return { ok: args[0] !== 'rev-parse', salida: '' };
      },
    });
    const creando = g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    await new Promise((r) => setTimeout(r, 10));
    const id = store.listar()[0]!.id;
    await g.terminar(id);
    soltar();
    await creando;
    expect(ptys).toHaveLength(0);
    expect(store.obtener(id)!.estado).toBe('detenida');
  });

  it('repo con espacios en el nombre: el worktree y su rama salen con un nombre válido', async () => {
    const conEspacios = join(raiz, 'Mi Web');
    mkdirSync(conEspacios);
    repoConCommit(conEspacios);
    const d = await crearWorktree(conEspacios, (await raizRepo(conEspacios))!, 'abcdef12-0000');
    expect(d.worktree).toBe(join(raiz, '.worktrees', 'Mi-Web-abcdef12'));
  });

  it('una sesión que figuraba viva de antes queda perdida al crear el gestor', () => {
    const s = store.crear({ botonId: 'claude-opus', carpeta: proyecto });
    nuevoGestor();
    expect(store.obtener(s.id)!.estado).toBe('perdida');
  });
});

// ---------- rutas ----------

describe('rutas de terminales', () => {
  const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };

  it('da los roles de una carpeta y crea una terminal con uno', async () => {
    mkdirSync(join(proyecto, '.claude', 'agents'), { recursive: true });
    writeFileSync(join(proyecto, '.claude', 'agents', 'revisor.md'), '---\nname: revisor\ndescription: Revisa.\n---\n\nRevisa todo.\n');
    const ctx = createContext(loadConfig({ databasePath: ':memory:', terminalesRaices: [raiz], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
    store = new TerminalStore(ctx.db);
    const app = createApp(ctx, { ai: null, terminales: nuevoGestor() });
    const r = await app.request(`/api/terminales/roles?carpeta=${encodeURIComponent(proyecto)}`, { headers: H });
    expect(await r.json()).toEqual({ roles: [{ nombre: 'revisor', descripcion: 'Revisa.', suplente: false, modelo: null, escribe: true }] });
    expect((await app.request(`/api/terminales/roles?carpeta=${encodeURIComponent(base)}`, { headers: H })).status).toBe(400);
    const creada = await app.request('/api/terminales', { method: 'POST', headers: H, body: JSON.stringify({ botonId: 'claude-haiku', carpeta: proyecto, rol: 'revisor' }) });
    expect(creada.status).toBe(201);
    expect(((await creada.json()) as { rol: string }).rol).toBe('revisor');
  });

  it('la lista trae plantillas e inventario, y crear acepta un perfil (plantilla o personalizado)', async () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:', terminalesRaices: [raiz], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
    store = new TerminalStore(ctx.db);
    const g = nuevoGestor({ inventario: () => ({ plugins: [], skills: ['graphify'], mcp: { claude: ['claude.ai'], codex: [], opencode: [] } }) });
    const app = createApp(ctx, { ai: null, terminales: g });
    const lista = (await (await app.request('/api/terminales', { headers: H })).json()) as { plantillas: { id: string }[]; plantillaPorDefecto: string; inventario: { mcp: object } };
    expect(lista.plantillas.map((p) => p.id)).toEqual(['completo', 'minimo', 'codigo', 'investigacion']);
    expect(lista.plantillaPorDefecto).toBe('completo');
    expect(lista.inventario.mcp).toHaveProperty('claude');
    const inv = await app.request(`/api/terminales/inventario?carpeta=${encodeURIComponent(proyecto)}`, { headers: H });
    expect(inv.status).toBe(200);
    expect(((await inv.json()) as { mcp: object }).mcp).toHaveProperty('codex');
    const fuera = await app.request(`/api/terminales/inventario?carpeta=${encodeURIComponent('C:\Windows')}`, { headers: H });
    expect(fuera.status).toBe(400);
    const r = await app.request('/api/terminales', { method: 'POST', headers: H, body: JSON.stringify({ botonId: 'claude-haiku', carpeta: proyecto, perfil: { skills: { graphify: 'solo-nombre' } } }) });
    expect(r.status).toBe(201);
    expect(((await r.json()) as { perfil: { plantilla: string } }).perfil.plantilla).toBe('personalizado');
    expect(ptys.at(-1)!.args).toContain('--settings');
    const malo = await app.request('/api/terminales', { method: 'POST', headers: H, body: JSON.stringify({ botonId: 'claude-haiku', carpeta: proyecto, perfil: { plugins: ['$(whoami)'] } }) });
    expect(malo.status).toBe(400);
    const tipoRaro = await app.request('/api/terminales', { method: 'POST', headers: H, body: JSON.stringify({ botonId: 'claude-haiku', carpeta: proyecto, perfil: 5 }) });
    expect(tipoRaro.status).toBe(400);
    g.cerrarTodo();
  });

  it('un solo SSE lleva la salida de varias terminales (el navegador solo abre 6 conexiones por servidor)', async () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:', terminalesRaices: [raiz], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
    store = new TerminalStore(ctx.db);
    const g = nuevoGestor();
    const app = createApp(ctx, { ai: null, terminales: g });
    const crear = async () => ((await (await app.request('/api/terminales', { method: 'POST', headers: H, body: JSON.stringify({ botonId: 'powershell', carpeta: proyecto }) })).json()) as { id: string }).id;
    const a = await crear();
    const b = await crear();
    ptys[0]!.pinta('a-uno');
    ptys[0]!.pinta('a-dos');
    ptys[1]!.pinta('b-uno');

    const ctrl = new AbortController();
    // «a» ya tiene el 1: solo le falta el 2. «b» desde el principio. Uno que no existe = «cerrada».
    const sse = await app.request(`/api/terminales/salidas?s=${a}:1&s=${b}:0&s=no-existe:0`, { headers: H, signal: ctrl.signal });
    expect(sse.headers.get('content-type')).toMatch(/text\/event-stream/);
    const lector = sse.body!.getReader();
    let texto = '';
    const hasta = async (algo: string) => {
      while (!texto.includes(algo)) texto += new TextDecoder().decode((await lector.read()).value);
    };
    await hasta(`"s":"${b}","seq"`);
    await hasta('event: cerrada');
    expect(texto).toContain(`{"s":"${a}","seq":2,"d":"a-dos"}`);
    expect(texto).not.toContain('a-uno');
    expect(texto).toContain(`{"s":"${b}","seq":1,"d":"b-uno"}`);
    expect(texto).toContain('{"s":"no-existe"}');
    ptys[1]!.pinta('b-dos');
    await hasta('b-dos');
    ctrl.abort();
    await lector.cancel().catch(() => undefined);

    // Número de antes de reiniciar el servidor: reinicio de esa terminal y su salida entera.
    const ctrl2 = new AbortController();
    const viejo = await app.request(`/api/terminales/salidas?s=${a}:500`, { headers: H, signal: ctrl2.signal });
    const l2 = viejo.body!.getReader();
    let t2 = '';
    while (!t2.includes('event: listo')) t2 += new TextDecoder().decode((await l2.read()).value);
    expect(t2).toContain(`event: reinicio\ndata: {"s":"${a}"}`);
    expect(t2).toContain('a-uno');
    expect(t2).toContain(`"viva":true`);
    ctrl2.abort();
    await l2.cancel().catch(() => undefined);

    expect((await app.request('/api/terminales/salidas', { headers: H })).status).toBe(400);
    const muchas = Array.from({ length: 7 }, (_, i) => `s=x${i}:0`).join('&');
    expect((await app.request(`/api/terminales/salidas?${muchas}`, { headers: H })).status).toBe(400);
    expect((await app.request(`/api/terminales/salidas?s=${a}:abc`, { headers: H })).status).toBe(400);
    g.cerrarTodo();
  });

  it('crea, escribe y lee la salida por SSE desde un número de secuencia', async () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:', terminalesRaices: [raiz], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
    store = new TerminalStore(ctx.db);
    const g = nuevoGestor();
    const app = createApp(ctx, { ai: null, terminales: g });

    const sinCsrf = await app.request('/api/terminales', { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1' }, body: '{}' });
    expect(sinCsrf.status).toBe(403);

    const r = await app.request('/api/terminales', { method: 'POST', headers: H, body: JSON.stringify({ botonId: 'powershell', carpeta: proyecto }) });
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };

    const e = await app.request(`/api/terminales/${id}/entrada`, { method: 'POST', headers: H, body: JSON.stringify({ datos: 'ls\r' }) });
    expect(e.status).toBe(204);
    expect(ptys[0]!.escrito).toEqual(['ls\r']);

    ptys[0]!.pinta('uno');
    ptys[0]!.pinta('dos');
    const ctrl = new AbortController();
    const sse = await app.request(`/api/terminales/${id}/salida?desde=1`, { headers: H, signal: ctrl.signal });
    expect(sse.headers.get('content-type')).toMatch(/text\/event-stream/);
    const lector = sse.body!.getReader();
    let texto = '';
    while (!texto.includes('event: listo')) texto += new TextDecoder().decode((await lector.read()).value);
    expect(texto).toContain('id: 2');
    expect(texto).toContain('data: "dos"');
    expect(texto).not.toContain('"uno"');
    ptys[0]!.pinta('tres');
    while (!texto.includes('"tres"')) texto += new TextDecoder().decode((await lector.read()).value);
    ctrl.abort();
    await lector.cancel().catch(() => undefined);

    const lista = (await (await app.request('/api/terminales', { headers: H })).json()) as { sesiones: { id: string; viva: boolean }[]; botones: unknown[] };
    expect(lista.sesiones).toEqual([expect.objectContaining({ id, viva: true })]);
    expect(lista.botones.length).toBeGreaterThan(0);

    const malo = await app.request(`/api/terminales/${id}/entrada`, { method: 'POST', headers: H, body: JSON.stringify({ datos: 'x'.repeat(70_000) }) });
    expect(malo.status).toBe(400);
    const no = await app.request('/api/terminales/no-existe/salida', { headers: H });
    expect(no.status).toBe(404);

    // Reconexión con un número de antes de reiniciar el servidor: reinicio y salida entera.
    const ctrl2 = new AbortController();
    const viejo = await app.request(`/api/terminales/${id}/salida`, { headers: { ...H, 'last-event-id': '500' }, signal: ctrl2.signal });
    const l2 = viejo.body!.getReader();
    let t2 = '';
    while (!t2.includes('event: listo')) t2 += new TextDecoder().decode((await l2.read()).value);
    expect(t2).toContain('event: reinicio');
    expect(t2).toContain('"uno"');
    ctrl2.abort();
    await l2.cancel().catch(() => undefined);
  });

  it('vincular una tarea del dashboard: al crear o después, solo si existe (paso 7)', async () => {
    const ctx = createContext(loadConfig({ databasePath: ':memory:', terminalesRaices: [raiz], ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 } }));
    store = new TerminalStore(ctx.db);
    const g = nuevoGestor();
    const app = createApp(ctx, { ai: null, terminales: g });
    const tarea = ctx.repos.tasks.insert({ title: 'Arreglar el login', notes: null, dueDate: null, dueTime: null, priority: 'media', status: 'pendiente', projectId: null, weight: 1, completedAt: null } as never);
    const post = (url: string, datos: unknown) => app.request(url, { method: 'POST', headers: H, body: JSON.stringify(datos) });
    expect((await post('/api/terminales', { botonId: 'powershell', carpeta: proyecto, taskId: 'no-existe' })).status).toBe(400);
    const r = await post('/api/terminales', { botonId: 'powershell', carpeta: proyecto, taskId: tarea.id });
    expect(r.status).toBe(201);
    const s = (await r.json()) as { id: string; taskId: string };
    expect(s.taskId).toBe(tarea.id);
    expect((await post(`/api/terminales/${s.id}/tarea`, { taskId: 'no-existe' })).status).toBe(400);
    const quitada = await post(`/api/terminales/${s.id}/tarea`, { taskId: null });
    expect(((await quitada.json()) as { taskId: string | null }).taskId).toBeNull();
    expect(store.obtener(s.id)!.taskId).toBeNull();
    expect((await post('/api/terminales/no-existe/tarea', { taskId: null })).status).toBe(404);
    g.cerrarTodo();
  });
});

// ---------- porcentaje de la lista de tareas y barra de tokens ----------

describe('progreso de las terminales de Claude', () => {
  it('la sesión lleva el progreso y soloFaltaCommit, y avisa cuando cambia (sin leer en cada vuelta)', async () => {
    let lecturas = 0;
    let valor: { total: number; completadas: number; porcentaje: number; actual: string | null; soloFaltaCommit: boolean } | null = null;
    const g = nuevoGestor({
      progreso: (s) => {
        lecturas++;
        return s.proveedor === 'claude' ? valor : null;
      },
    });
    const s = await g.crear({ botonId: 'claude-sonnet', carpeta: proyecto });
    expect(g.state().sesiones[0]).toMatchObject({ progreso: null, soloFaltaCommit: false });
    valor = { total: 2, completadas: 1, porcentaje: 50, actual: 'Commit', soloFaltaCommit: true };
    reloj += 5000;
    g.revisar();
    const ev = eventos.find((e) => e.tipo === 'progreso');
    expect(ev).toEqual({ tipo: 'progreso', sesionId: s.id, progreso: valor, soloFaltaCommit: true });
    expect(g.state().sesiones[0]).toMatchObject({ progreso: { porcentaje: 50 }, soloFaltaCommit: true });
    const antes = lecturas;
    g.revisar(); // dentro de la pausa: no vuelve a leer
    expect(lecturas).toBe(antes);
    g.cerrarTodo();
  });

  it('GET /terminales/tokens devuelve solo porcentajes y reinicios', async () => {
    const f = join(base, 'limite.json');
    const ahora = Date.now();
    writeFileSync(f, JSON.stringify({ ts: ahora, rate_limits: { five_hour: { used_percentage: 40, resets_at: ahora / 1000 + 3600 }, seven_day: { used_percentage: 10, resets_at: ahora / 1000 + 86400 } }, secreto: 'x' }));
    const g = nuevoGestor();
    const app = terminalesRoutes(g, [raiz], E, undefined, undefined, undefined, undefined, f);
    const r = await app.request('/terminales/tokens');
    expect(r.status).toBe(200);
    const j = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(j).sort()).toEqual(['actualizado', 'cincoHoras', 'sieteDias']);
    expect(j.cincoHoras).toMatchObject({ porcentaje: 40 });
    const sin = terminalesRoutes(g, [raiz], E, undefined, undefined, undefined, undefined, join(base, 'no-existe.json'));
    expect(await (await sin.request('/terminales/tokens')).json()).toBeNull();
    g.cerrarTodo();
  });

  it('las medidas aceptan terminales bajas (no se mandan al pty más filas de las visibles)', async () => {
    const g = nuevoGestor();
    const s = await g.crear({ botonId: 'powershell', carpeta: proyecto });
    g.redimensionar(s.id, 80, 3);
    expect(ptys[0]!.medidas).toEqual([[80, 3]]);
    g.cerrarTodo();
  });
});
