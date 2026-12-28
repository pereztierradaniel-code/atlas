// Fase 7, paso 7: herramientas de Atlas para la app de terminales.
import { describe, expect, it } from 'vitest';
import type { NuevaTerminal, TerminalResumen, TerminalSession, TerminalStatus } from '@shared/terminales';
import { classifyTool, describeTool } from '../src/server/engine/permissions';
import { buscarTerminal, crearTerminalesLink, limpiarTexto, resolverCarpeta, resumenTerminales } from '../src/server/terminales/atlasLink';
import type { TerminalManager } from '../src/server/terminales/gestor';

function resumen(extra: Partial<TerminalResumen> = {}): TerminalResumen {
  return {
    id: 't1',
    nombre: 'Web Demo',
    proveedor: 'claude',
    botonId: 'claude-sonnet',
    esfuerzo: null, modelo: 'claude-sonnet-5-5',
    carpeta: 'C:\\Proyectos\\web-demo',
    worktree: null,
    rol: null,
    cliSessionId: null,
    perfil: null,
    modo: 'independiente',
    taskId: null,
    estado: 'esperando',
    cols: 80,
    rows: 24,
    exitCode: null,
    createdAt: '',
    updatedAt: '',
    endedAt: null,
    vista: ['a', 'b', 'c', 'd', 'e'],
    servidores: [],
    viva: true,
    aviso: null,
    progreso: null,
    soloFaltaCommit: false,
    ...extra,
  };
}

/** Gestor falso: solo lo que usa el enlace. */
function gestorFalso(sesiones: TerminalResumen[], opts: { estadoTrasCrear?: TerminalStatus[] } = {}) {
  const escrito: [string, string][] = [];
  const creadas: NuevaTerminal[] = [];
  const estados = [...(opts.estadoTrasCrear ?? ['esperando'])];
  const g = {
    state: () => ({ sesiones }),
    estaViva: (id: string) => sesiones.find((s) => s.id === id)?.viva ?? false,
    escribir: (id: string, datos: string) => void escrito.push([id, datos]),
    obtener: (id: string) => {
      const s = sesiones.find((x) => x.id === id)!;
      if (estados.length) s.estado = estados.shift()!;
      return s as TerminalSession;
    },
    crear: async (p: NuevaTerminal) => {
      creadas.push(p);
      const s = resumen({ id: `n${creadas.length}`, nombre: p.nombre ?? 'Nueva', estado: 'iniciando', carpeta: p.carpeta });
      sesiones.push(s);
      return s as TerminalSession;
    },
  };
  return { gestor: g as unknown as TerminalManager, escrito, creadas };
}

const link = (g: TerminalManager) =>
  crearTerminalesLink({
    gestor: g,
    raices: ['C:\\Proyectos'],
    tituloTarea: (id) => (id === 'k1' ? 'Arreglar el login' : null),
    tareaExiste: (id) => id === 'k1',
    listarCarpetas: () => ['web-demo', 'Api Pagos'],
    esperar: async () => undefined,
    esperaListaMs: 50,
  });

describe('piezas puras', () => {
  it('limpiarTexto deja una línea sin caracteres de control', () => {
    expect(limpiarTexto('hola\nmundo\x03\x1b[2J\tya ')).toBe('hola mundo[2J ya');
    expect(limpiarTexto('x'.repeat(5000))).toHaveLength(4000);
  });

  it('buscarTerminal por id, nombre exacto o prefijo único', () => {
    const ss = [resumen(), resumen({ id: 't2', nombre: 'Api Pagos' }), resumen({ id: 't3', nombre: 'Api Notas' })];
    expect(buscarTerminal(ss, 't2')).toMatchObject({ nombre: 'Api Pagos' });
    expect(buscarTerminal(ss, 'web demo')).toMatchObject({ id: 't1' });
    expect(buscarTerminal(ss, 'Api')).toEqual({ error: 'Hay varias terminales que se llaman así: Api Pagos, Api Notas.' });
    expect(buscarTerminal(ss, 'nada')).toEqual({ error: 'No hay ninguna terminal «nada».' });
  });

  it('resolverCarpeta busca el nombre del proyecto dentro de la raíz', () => {
    expect(resolverCarpeta('api pagos', ['C:\\Proyectos'], ['Api Pagos'])).toMatch(/Proyectos[\\/]Api Pagos$/);
    expect(resolverCarpeta('C:\\Otra\\cosa', ['C:\\Proyectos'], [])).toBe('C:\\Otra\\cosa');
  });

  it('el resumen no lleva rutas completas y sí la tarea y las últimas 4 líneas', () => {
    const r = JSON.parse(resumenTerminales([resumen({ taskId: 'k1' })], ['web-demo'], (id) => (id === 'k1' ? 'Arreglar el login' : null)));
    expect(r.terminales[0]).toMatchObject({ nombre: 'Web Demo', proyecto: 'web-demo', tarea: 'Arreglar el login', ultimasLineas: ['b', 'c', 'd', 'e'] });
    expect(JSON.stringify(r.terminales)).not.toContain('Proyectos');
    expect(r.botones.some((b: { id: string }) => b.id === 'claude-opus')).toBe(true);
  });
});

describe('encargar_terminal', () => {
  it('escribe el texto y luego Enter por separado', async () => {
    const f = gestorFalso([resumen()]);
    expect(await link(f.gestor).encargar({ accion: 'escribir', terminal: 'web demo', texto: 'revisa\nel login' })).toBe('Escrito en Web Demo. Te aviso cuando termine o pida permiso.');
    expect(f.escrito).toEqual([
      ['t1', 'revisa el login'],
      ['t1', '\r'],
    ]);
  });

  it('si empieza a pedir permiso mientras escribe, no pulsa Enter', async () => {
    const sesiones = [resumen()];
    const f = gestorFalso(sesiones, { estadoTrasCrear: [] });
    const l = crearTerminalesLink({
      gestor: f.gestor,
      raices: ['C:\\Proyectos'],
      tituloTarea: () => null,
      tareaExiste: () => false,
      listarCarpetas: () => [],
      esperar: async () => void (sesiones[0]!.estado = 'permiso'),
    });
    expect(await l.encargar({ accion: 'escribir', terminal: 'Web Demo', texto: 'sigue' })).toMatch(/no he pulsado Enter/);
    expect(f.escrito).toEqual([['t1', 'sigue']]);
  });

  it('nunca contesta a una terminal que pide permiso ni escribe en una parada', async () => {
    const f = gestorFalso([resumen({ estado: 'permiso' }), resumen({ id: 't2', nombre: 'Parada', viva: false, estado: 'completada' })]);
    expect(await link(f.gestor).encargar({ accion: 'escribir', terminal: 'Web Demo', texto: 'sí' })).toMatch(/pidiendo permiso/);
    expect(await link(f.gestor).encargar({ accion: 'escribir', terminal: 'Parada', texto: 'hola' })).toMatch(/no está en marcha/);
    expect(f.escrito).toEqual([]);
  });

  it('crea con botón de la lista, carpeta del proyecto y tarea; nunca acepta avisos de secretos', async () => {
    const f = gestorFalso([], { estadoTrasCrear: ['iniciando', 'activa', 'esperando'] });
    const r = await link(f.gestor).encargar({ accion: 'crear', boton: 'claude-sonnet', carpeta: 'web-demo', nombre: 'Login', tarea: 'k1', texto: 'arregla el login' });
    expect(r).toBe('Terminal Login (Claude Sonnet) creada y con el encargo escrito. Te aviso cuando termine o pida permiso.');
    expect(f.creadas[0]).toMatchObject({ botonId: 'claude-sonnet', nombre: 'Login', taskId: 'k1' });
    expect(f.creadas[0]!.carpeta).toMatch(/Proyectos[\\/]web-demo$/);
    expect(f.creadas[0]!.aceptarAvisos).toBeUndefined();
    expect(f.escrito.map((e) => e[1])).toEqual(['arregla el login', '\r']);
  });

  it('rechaza botones o tareas que no existen, y no escribe si no se queda lista', async () => {
    const f = gestorFalso([], { estadoTrasCrear: ['iniciando', 'iniciando', 'iniciando', 'iniciando'] });
    expect(await link(f.gestor).encargar({ accion: 'crear', boton: 'bash', carpeta: 'web-demo' })).toMatch(/Ese botón no existe/);
    expect(await link(f.gestor).encargar({ accion: 'crear', boton: 'codex', carpeta: 'web-demo', tarea: 'zz' })).toBe('Esa tarea del dashboard no existe.');
    expect(await link(f.gestor).encargar({ accion: 'crear', boton: 'codex', carpeta: 'web-demo', texto: 'hola' })).toMatch(/no se ha quedado lista/);
    expect(f.escrito).toEqual([]);
  });

  it('los errores del gestor vuelven como texto', async () => {
    const f = gestorFalso([]);
    (f.gestor as unknown as { crear: () => Promise<never> }).crear = async () => {
      throw new Error('En la carpeta hay archivos que parecen secretos');
    };
    expect(await link(f.gestor).encargar({ accion: 'crear', boton: 'codex', carpeta: 'Api Pagos' })).toBe('No se pudo: En la carpeta hay archivos que parecen secretos');
  });
});

describe('permisos de Atlas', () => {
  it('leer terminales no pregunta; encargar siempre pide permiso con una frase clara', () => {
    expect(classifyTool('mcp__atlas__terminales', {}).level).toBe('allow');
    expect(classifyTool('mcp__atlas__encargar_terminal', { accion: 'escribir' }).level).toBe('ask');
    expect(describeTool('mcp__atlas__encargar_terminal', { accion: 'escribir', terminal: 'Web Demo', texto: 'hola' })).toBe('Escribir en la terminal Web Demo: hola');
    expect(describeTool('mcp__atlas__encargar_terminal', { accion: 'crear', boton: 'codex', carpeta: 'web-demo', texto: 'revisa' })).toBe('Crear una terminal codex en web-demo y escribirle: revisa');
  });
});
