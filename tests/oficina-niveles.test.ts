import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { Ejecutor, Semaforo } from '../src/server/oficina/equipo/ejecutor';
import { defaultFloors } from '../src/server/oficina/floors';
import { pasaEnMedio } from '../src/server/oficina/nivel-permiso';
import { FloorSession, Office, PERMISO_TOPE } from '../src/server/oficina/office';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { TaskBus } from '../src/server/oficina/tareas/bus';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

let dir: string;
let piso: string;
let cerebro: string;
let ctx: AppContext;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'niveles-'));
  piso = join(dir, 'inv');
  cerebro = join(dir, 'vault');
  mkdirSync(piso);
  mkdirSync(cerebro);
  mkdirSync(join(dir, 'fuera'));
  ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: cerebro }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('nivel «medio»', () => {
  const pasa = (name: string, input: Record<string, unknown>) => pasaEnMedio(name, input, [piso, cerebro], piso);

  it('deja crear y editar dentro de la carpeta del piso y del cerebro', () => {
    expect(pasa('Write', { file_path: join(piso, 'trabajo', 'nuevo', '1.md') })).toBe(true);
    expect(pasa('Edit', { file_path: 'informe.md' })).toBe(true);
    expect(pasa('Write', { file_path: join(cerebro, 'Empresa', 'nota.md') })).toBe(true);
  });

  it('pregunta fuera de esas carpetas, también si se sale con «..» o por un enlace', () => {
    expect(pasa('Write', { file_path: join(dir, 'fuera', 'a.md') })).toBe(false);
    expect(pasa('Write', { file_path: '../fuera/a.md' })).toBe(false);
    symlinkSync(join(dir, 'fuera'), join(piso, 'atajo'), 'junction');
    expect(pasa('Write', { file_path: join(piso, 'atajo', 'a.md') })).toBe(false);
    expect(pasa('Write', {})).toBe(false);
    expect(pasa('Write', { file_path: piso })).toBe(false);
  });

  it('pregunta por la configuración y las instrucciones de los agentes', () => {
    for (const ruta of ['.claude/settings.json', '.git/hooks/pre-commit', '.mcp.json', 'CLAUDE.md', 'sub/AGENTS.md', 'CLAUDE~1.MD', 'CLAUDE.md.', 'a.md:oculto']) {
      expect(pasa('Write', { file_path: ruta }), ruta).toBe(false);
    }
  });

  it('deja los comandos de consulta y pregunta por los demás', () => {
    expect(pasa('Bash', { command: 'ls -la trabajo' })).toBe(true);
    expect(pasa('PowerShell', { command: 'Get-ChildItem trabajo' })).toBe(true);
    for (const command of ['mkdir x', 'ls; curl http://x', 'ls\ncurl http://x', 'ls > a', 'git log --output=a', 'git push', 'ls $(whoami)']) {
      expect(pasa('Bash', { command }), command).toBe(false);
    }
  });

  it('deja consultar la memoria y pregunta por envíos y herramientas desconocidas', () => {
    expect(pasa('mcp__plugin_claude-mem_mcp-search__work_state_read', {})).toBe(true);
    expect(pasa('mcp__plugin_claude-mem_mcp-search__work_state_write', {})).toBe(false);
    expect(pasa('mcp__gmail__send_message', {})).toBe(false);
  });
});

describe('nivel del piso', () => {
  const sesion = () => {
    const f = defaultFloors({ OFICINA_STARTUP_DIR: piso })[0]!;
    return new FloorSession(ctx, { ...f, cwd: piso });
  };
  const clasificar = (s: FloorSession, name: string, input: Record<string, unknown>) =>
    (s as unknown as { classify(n: string, i: Record<string, unknown>, c: string, strict: boolean): { level: string } }).classify(name, input, piso, false).level;

  it('cambia en caliente entre preguntar, medio y todo; lo bloqueado sigue bloqueado', () => {
    const s = sesion();
    const escribir = { file_path: join(piso, 'a.md') };
    expect(s.nivel).toBe('preguntar');
    expect(clasificar(s, 'Write', escribir)).toBe('ask');
    s.setNivel('medio');
    expect(clasificar(s, 'Write', escribir)).toBe('allow');
    expect(clasificar(s, 'Bash', { command: 'npm install x' })).toBe('ask');
    s.setNivel('todo');
    expect(clasificar(s, 'Bash', { command: 'npm install x' })).toBe('allow');
    expect(clasificar(s, 'Bash', { command: 'git push --force' })).toBe('deny');
  });

  it('el «Automático» guardado de antes equivale a «todo»', () => {
    ctx.kv.set('oficina:startup:auto', true);
    const s = sesion();
    expect(s.nivel).toBe('todo');
    s.setNivel('preguntar');
    expect(s.nivel).toBe('preguntar');
  });

  it('«todo» no contesta por Dani a la pregunta del tope de tokens', async () => {
    const s = sesion();
    const corte = new AbortController();
    void (s as unknown as { preguntar(t: string, r: string, o: object): Promise<boolean> }).preguntar(PERMISO_TOPE, '¿Seguir?', { signal: corte.signal });
    s.setNivel('todo');
    expect(s.state().pending.map((p) => p.tool)).toEqual([PERMISO_TOPE]);
    corte.abort();
    await tick();
    expect(s.state().pending).toEqual([]);
  });

  it('la oficina publica el nivel de cada piso', () => {
    const o = new Office(ctx, { floors: defaultFloors({ OFICINA_STARTUP_DIR: piso }), recordDir: null });
    expect(o.setNivel('startup', 'medio')).toBe(true);
    expect(o.state().floors[0]!.nivel).toBe('medio');
  });
});

describe('tope de tokens que pregunta', () => {
  function montar(respuestas: boolean[]) {
    const bus = new TaskBus(new TaskStore(ctx.db, () => ctx.now()));
    const preguntas: { tokens: number; tope: number }[] = [];
    const corridos: string[] = [];
    const ejecutor = new Ejecutor({
      bus,
      corredor: () => ({
        ejecutar: async (e) => {
          corridos.push(e.rol);
          return { resultado: 'ok', tokensIn: 100, tokensOut: 20, coste: 0, modeloUsado: e.modelo };
        },
      }),
      cwd: piso,
      semaforo: new Semaforo(2),
      topeTokens: 100,
      alTope: async (_id, tokens, tope) => {
        preguntas.push({ tokens, tope });
        return respuestas.shift() ?? false;
      },
    });
    const tarea = bus.crearTarea({ planta: 'startup', origen: 'chat', instruccion: 'x', textoOriginal: null, mensajeId: 'm1', topeTokens: 100 }).tarea;
    return { bus, ejecutor, preguntas, corridos, id: tarea.id };
  }
  const plan = [
      { id: 'a', rol: 'A', modelo: 'claude-haiku', instruccion: 'a' },
      { id: 'b', rol: 'B', modelo: 'claude-haiku', instruccion: 'b', depende_de: ['a'] },
  ];

  it('si Dani dice que sí, amplía el tope y sigue sin perder agentes', async () => {
    const m = montar([true, true]);
    const r = await m.ejecutor.lanzar(m.id, plan);
    expect(r.ok && r.cortado).toBeNull();
    expect(m.corridos).toEqual(['A', 'B']);
    expect(m.preguntas[0]).toEqual({ tokens: 120, tope: 100 });
    expect(m.bus.store.tarea(m.id)!.topeTokens).toBeGreaterThanOrEqual(220);
  });

  it('si Dani dice que no, se corta y no lanza más', async () => {
    const m = montar([false]);
    const r = await m.ejecutor.lanzar(m.id, plan);
    expect(r.ok && r.cortado).toMatch(/tope de tokens/);
    expect(m.corridos).toEqual(['A']);
  });

  it('sin respuesta, pasar el tope y medio más corta igualmente', () => {
    const m = montar([]);
    expect(m.ejecutor.vigilarTope(m.id, 151)).toBe('151 de 100');
  });
});
