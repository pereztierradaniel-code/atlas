import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalResumen } from '../src/shared/terminales';
import {
  abrirEnPanel,
  agruparProyectos,
  avisosDe,
  crearAgrupador,
  filtrarSesiones,
  FILTROS_VACIOS,
  nombreProyecto,
  quitarDelPanel,
} from '../src/client/pages/terminales/interfaz';
import { normalizarTema, TEMAS, TEMA_POR_DEFECTO } from '../src/client/pages/terminales/temas';
import { terminalsUrl } from '../electron/logic.mjs';
import { CanalSalidas } from '../src/client/pages/terminales/canalSalidas';

function ses(id: string, extra: Partial<TerminalResumen> = {}): TerminalResumen {
  return {
    id,
    nombre: `T ${id}`,
    proveedor: 'claude',
    botonId: 'claude-sonnet',
    esfuerzo: null, modelo: 'claude-sonnet-5-5',
    carpeta: 'C:\\Users\\usuario\\Documents\\Proyectos\\Web',
    worktree: null,
    rol: null,
    cliSessionId: null,
    perfil: null,
    modo: 'independiente',
    taskId: null,
    estado: 'activa',
    cols: 120,
    rows: 30,
    exitCode: null,
    createdAt: '2026-11-14T10:00:00.000Z',
    updatedAt: '2026-11-14T10:00:00.000Z',
    endedAt: null,
    vista: [],
    servidores: [],
    viva: true,
    aviso: null,
    progreso: null,
    soloFaltaCommit: false,
    ...extra,
  };
}

describe('panel derecho (hasta 4 terminales)', () => {
  it('añade hasta 3 y la nueva queda seleccionada', () => {
    let p = abrirEnPanel({ pila: [], seleccionada: null }, 'a');
    p = abrirEnPanel(p, 'b');
    p = abrirEnPanel(p, 'c');
    expect(p).toEqual({ pila: ['a', 'b', 'c'], seleccionada: 'c' });
  });

  it('con 4 abiertas, la nueva sustituye a la seleccionada en su sitio', () => {
    const p = abrirEnPanel({ pila: ['a', 'b', 'c', 'e'], seleccionada: 'b' }, 'd');
    expect(p).toEqual({ pila: ['a', 'd', 'c', 'e'], seleccionada: 'd' });
  });

  it('si ya está abierta solo la selecciona', () => {
    expect(abrirEnPanel({ pila: ['a', 'b'], seleccionada: 'a' }, 'b')).toEqual({ pila: ['a', 'b'], seleccionada: 'b' });
  });

  it('al quitar la seleccionada pasa a la vecina', () => {
    expect(quitarDelPanel({ pila: ['a', 'b', 'c'], seleccionada: 'b' }, 'b')).toEqual({ pila: ['a', 'c'], seleccionada: 'c' });
    expect(quitarDelPanel({ pila: ['a', 'b'], seleccionada: 'b' }, 'b')).toEqual({ pila: ['a'], seleccionada: 'a' });
    expect(quitarDelPanel({ pila: ['a'], seleccionada: 'a' }, 'a')).toEqual({ pila: [], seleccionada: null });
    expect(quitarDelPanel({ pila: ['a', 'b'], seleccionada: 'a' }, 'b')).toEqual({ pila: ['a'], seleccionada: 'a' });
  });

  it('respeta un máximo distinto', () => {
    expect(abrirEnPanel({ pila: ['a', 'b'], seleccionada: 'a' }, 'c', 2)).toEqual({ pila: ['c', 'b'], seleccionada: 'c' });
  });
});

describe('proyectos y filtros', () => {
  it('el proyecto es la última carpeta de la ruta', () => {
    expect(nombreProyecto('C:\\Users\\usuario\\Documents\\Proyectos\\Mi Web')).toBe('Mi Web');
    expect(nombreProyecto('C:/a/b/')).toBe('b');
  });

  it('agrupa por carpeta con el total y las vivas', () => {
    const grupos = agruparProyectos([
      ses('1'),
      ses('2', { viva: false, estado: 'completada' }),
      ses('3', { carpeta: 'C:\\P\\Api' }),
    ]);
    expect(grupos).toEqual([
      { nombre: 'Api', ruta: 'C:\\P\\Api', total: 1, vivas: 1 },
      { nombre: 'Web', ruta: 'C:\\Users\\usuario\\Documents\\Proyectos\\Web', total: 2, vivas: 1 },
    ]);
  });

  it('filtra por proyecto, estado y proveedor', () => {
    const lista = [ses('1'), ses('2', { proveedor: 'codex', estado: 'permiso' }), ses('3', { carpeta: 'C:\\P\\Api', estado: 'fallida', viva: false })];
    expect(filtrarSesiones(lista, FILTROS_VACIOS).map((s) => s.id)).toEqual(['1', '2', '3']);
    expect(filtrarSesiones(lista, { ...FILTROS_VACIOS, proyecto: 'C:\\P\\Api' }).map((s) => s.id)).toEqual(['3']);
    expect(filtrarSesiones(lista, { ...FILTROS_VACIOS, estados: ['permiso', 'fallida'] }).map((s) => s.id)).toEqual(['2', '3']);
    expect(filtrarSesiones(lista, { ...FILTROS_VACIOS, proveedores: ['claude'] }).map((s) => s.id)).toEqual(['1', '3']);
  });

  it('avisos discretos: piden permiso, fallidas o con aviso del servidor', () => {
    const lista = [ses('1'), ses('2', { estado: 'permiso' }), ses('3', { estado: 'fallida' }), ses('4', { aviso: 'Sin worktree' })];
    expect(avisosDe(lista).map((a) => [a.sesion.id, a.tipo])).toEqual([
      ['2', 'permiso'],
      ['3', 'error'],
      ['4', 'aviso'],
    ]);
  });
});

describe('agrupador de teclas', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('junta lo escrito en ~10 ms en un solo envío', () => {
    const envios: string[] = [];
    const a = crearAgrupador((d) => envios.push(d), 10);
    a.poner('h');
    a.poner('o');
    a.poner('la');
    expect(envios).toEqual([]);
    vi.advanceTimersByTime(10);
    expect(envios).toEqual(['hola']);
    a.poner('\r');
    a.vaciar();
    expect(envios).toEqual(['hola', '\r']);
  });

  it('corta los envíos enormes en trozos de 64 KB como mucho', () => {
    const envios: string[] = [];
    const a = crearAgrupador((d) => envios.push(d), 10);
    a.poner('x'.repeat(70_000));
    a.vaciar();
    expect(envios.map((e) => e.length)).toEqual([64 * 1024, 70_000 - 64 * 1024]);
  });

  it('no parte un emoji entre dos envíos', () => {
    const envios: string[] = [];
    const a = crearAgrupador((d) => envios.push(d), 10);
    a.poner('x'.repeat(64 * 1024 - 1) + '😀' + 'fin');
    a.vaciar();
    expect(envios[0]!.length).toBe(64 * 1024 - 1);
    expect(envios[1]).toBe('😀fin');
  });
});

describe('canal de salida compartido', () => {
  it('reparte por terminal, descarta repetidos al reconectar y pide desde lo que ya tiene', () => {
    const c = new CanalSalidas();
    const a: string[] = [];
    const b: string[] = [];
    let reinicios = 0;
    let fines = 0;
    const nada = () => undefined;
    c.suscribir('a', { salida: (d) => a.push(d), reinicio: () => reinicios++, listo: nada, fin: () => fines++, reanudada: nada });
    c.suscribir('b', { salida: (d) => b.push(d), reinicio: nada, listo: nada, fin: nada, reanudada: nada });
    c.poner(['b', 'a']);
    expect(c.url()).toBe('/api/terminales/salidas?s=a:0&s=b:0');
    c.recibir('salida', JSON.stringify({ s: 'a', seq: 1, d: 'uno' }));
    c.recibir('salida', JSON.stringify({ s: 'a', seq: 2, d: 'dos' }));
    c.recibir('salida', JSON.stringify({ s: 'b', seq: 7, d: 'otra' }));
    c.recibir('salida', JSON.stringify({ s: 'a', seq: 2, d: 'dos' })); // repetido tras reconectar
    expect(a).toEqual(['uno', 'dos']);
    expect(b).toEqual(['otra']);
    expect(c.url()).toBe('/api/terminales/salidas?s=a:2&s=b:7');
    c.recibir('reinicio', JSON.stringify({ s: 'a' }));
    c.recibir('salida', JSON.stringify({ s: 'a', seq: 1, d: 'de nuevo' }));
    expect(a).toEqual(['uno', 'dos', 'de nuevo']);
    expect(reinicios).toBe(1);
    c.recibir('fin', JSON.stringify({ s: 'a' }));
    c.recibir('salida', 'no es json');
    expect(fines).toBe(1);
    // Al quitar «b» del panel se olvida su seq: si vuelve, se pide entera.
    c.poner(['a']);
    c.poner(['a', 'b']);
    expect(c.url()).toBe('/api/terminales/salidas?s=a:1&s=b:0');
    c.cerrar();
  });

  describe('conexión colgada (sin cerrarse) tras reiniciar el servidor', () => {
    class EsFalso {
      static todos: EsFalso[] = [];
      static readonly CLOSED = 2;
      readyState = 1;
      cerrado = false;
      oyentes = new Map<string, (e: { data: string }) => void>();
      onerror: (() => void) | null = null;
      constructor(public url: string) {
        EsFalso.todos.push(this);
      }
      addEventListener(t: string, fn: (e: { data: string }) => void) {
        this.oyentes.set(t, fn);
      }
      close() {
        this.cerrado = true;
        this.readyState = 2;
      }
    }
    beforeEach(() => {
      vi.useFakeTimers();
      EsFalso.todos = [];
      vi.stubGlobal('EventSource', EsFalso);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it('sin latido en 45 s vuelve a abrir la conexión; con latido, no', () => {
      const c = new CanalSalidas();
      c.poner(['a']);
      expect(EsFalso.todos).toHaveLength(1);
      for (let i = 0; i < 4; i++) {
        vi.advanceTimersByTime(15_000);
        EsFalso.todos[0]!.oyentes.get('ping')?.({ data: '' });
      }
      expect(EsFalso.todos).toHaveLength(1);
      vi.advanceTimersByTime(50_000); // el servidor murió y el proxy dejó la conexión abierta
      expect(EsFalso.todos[0]!.cerrado).toBe(true);
      expect(EsFalso.todos).toHaveLength(2);
      c.cerrar();
      vi.advanceTimersByTime(100_000);
      expect(EsFalso.todos).toHaveLength(2); // cerrado del todo: el vigía también se para
    });
  });
});

describe('temas', () => {
  it('Symvibe es el de por defecto y hay un segundo Atlas azul', () => {
    expect(TEMA_POR_DEFECTO).toBe('symvibe');
    expect(TEMAS.map((t) => t.id)).toEqual(['symvibe', 'atlas']);
    expect(TEMAS[0]?.vars['--tm-bg']).toBe('#14110E');
  });

  it('un tema desconocido vuelve al de por defecto', () => {
    expect(normalizarTema('atlas')).toBe('atlas');
    expect(normalizarTema('rosa')).toBe('symvibe');
    expect(normalizarTema(null)).toBe('symvibe');
  });
});

describe('ventana de Electron', () => {
  it('dirección de las terminales', () => {
    expect(terminalsUrl('http://127.0.0.1:4310')).toBe('http://127.0.0.1:4310/terminales');
  });
});
