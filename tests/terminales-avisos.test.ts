// Fase 7, paso 7: avisos de la app de terminales para Atlas (pide permiso, terminado, error).
import { beforeEach, describe, expect, it } from 'vitest';
import type { TerminalEvent, TerminalSession, TerminalStatus } from '@shared/terminales';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { avisosPendientes } from '../src/server/oficina/avisos';
import { avisoDeTerminal, seguir, TerminalNotifier, TURNO_LARGO_MS, type Seguimiento } from '../src/server/terminales/avisos';

let ctx: AppContext;
beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }));
});

function sesion(extra: Partial<TerminalSession> = {}): TerminalSession {
  return {
    id: 't1',
    nombre: 'Web Demo',
    proveedor: 'claude',
    botonId: 'claude-opus',
    esfuerzo: null, modelo: null,
    carpeta: 'C:/Proyectos/web',
    worktree: null,
    rol: null,
    cliSessionId: null,
    perfil: null,
    modo: 'independiente',
    taskId: null,
    estado: 'activa',
    cols: 80,
    rows: 24,
    exitCode: null,
    createdAt: '',
    updatedAt: '',
    endedAt: null,
    ...extra,
  };
}

const trabajando = (desde: number): Seguimiento => ({ estado: 'activa', trabajandoDesde: desde });

describe('avisoDeTerminal', () => {
  it('avisa cuando una terminal empieza a pedir permiso', () => {
    const a = avisoDeTerminal(sesion(), trabajando(0), 'permiso', 1000, null);
    expect(a).toMatchObject({ tipo: 'ayuda', terminal: 't1', demo: false });
    expect(a!.texto).toBe('La terminal Web Demo pide permiso.');
  });

  it('no repite si ya estaba pidiendo permiso', () => {
    expect(avisoDeTerminal(sesion(), { estado: 'permiso', trabajandoDesde: 0 }, 'permiso', 1000, null)).toBeNull();
  });

  it('nombra la tarea vinculada', () => {
    const a = avisoDeTerminal(sesion(), trabajando(0), 'permiso', 1000, 'Arreglar el login');
    expect(a!.texto).toBe('La terminal Web Demo (tarea «Arreglar el login») pide permiso.');
  });

  it('fin de turno largo (≥ 1 min trabajando) = terminado', () => {
    const a = avisoDeTerminal(sesion(), trabajando(0), 'esperando', TURNO_LARGO_MS, null);
    expect(a).toMatchObject({ tipo: 'terminado' });
    expect(a!.texto).toBe('La terminal Web Demo ha terminado y espera tu respuesta.');
  });

  it('fin de turno corto no avisa', () => {
    expect(avisoDeTerminal(sesion(), trabajando(0), 'esperando', TURNO_LARGO_MS - 1, null)).toBeNull();
  });

  it('PowerShell no avisa por fin de turno (su detector no es fiable), solo al cerrarse', () => {
    const ps = sesion({ proveedor: 'powershell' });
    expect(avisoDeTerminal(ps, trabajando(0), 'esperando', 10 * TURNO_LARGO_MS, null)).toBeNull();
    expect(avisoDeTerminal(ps, trabajando(0), 'completada', 1, null)).toMatchObject({ tipo: 'terminado' });
  });

  it('cerrarse con éxito = terminado; fallar = error con el código', () => {
    expect(avisoDeTerminal(sesion(), { estado: 'esperando', trabajandoDesde: null }, 'completada', 1, null)!.texto).toBe('La terminal Web Demo se ha cerrado al acabar.');
    const e = avisoDeTerminal(sesion({ exitCode: 3 }), trabajando(0), 'fallida', 1, null);
    expect(e).toMatchObject({ tipo: 'error' });
    expect(e!.texto).toBe('La terminal Web Demo ha fallado (código 3).');
  });

  it('detenerla Dani o ponerse a trabajar no avisa', () => {
    expect(avisoDeTerminal(sesion(), trabajando(0), 'detenida', 1, null)).toBeNull();
    expect(avisoDeTerminal(sesion(), { estado: 'esperando', trabajandoDesde: null }, 'activa', 1, null)).toBeNull();
  });
});

describe('seguir', () => {
  it('el tiempo trabajando cuenta desde que empieza y sigue durante un permiso', () => {
    let s = seguir(undefined, 'esperando', 0);
    s = seguir(s, 'activa', 100);
    expect(s.trabajandoDesde).toBe(100);
    s = seguir(s, 'permiso', 200);
    s = seguir(s, 'activa', 300);
    expect(s.trabajandoDesde).toBe(100);
    s = seguir(s, 'esperando', 400);
    expect(s.trabajandoDesde).toBeNull();
  });
});

describe('TerminalNotifier', () => {
  type SesionConCommit = TerminalSession & { soloFaltaCommit?: boolean };
  function fuente(sesiones: SesionConCommit[]) {
    let oyente: (ev: TerminalEvent) => void = () => undefined;
    return {
      on: (fn: (ev: TerminalEvent) => void) => ((oyente = fn), () => undefined),
      state: () => ({ sesiones }),
      emitir: (sesionId: string, estado: TerminalStatus, exitCode?: number | null) => {
        const s = sesiones.find((x) => x.id === sesionId)!;
        s.estado = estado;
        if (exitCode !== undefined) s.exitCode = exitCode;
        oyente({ tipo: 'estado', sesionId, estado, exitCode });
      },
      /** Simula al otro trabajador: el gestor marca la sesión y emite «actualizada». */
      marcarCommit: (sesionId: string, valor: boolean) => {
        const s = sesiones.find((x) => x.id === sesionId)!;
        s.soloFaltaCommit = valor;
        oyente({ tipo: 'actualizada', sesion: { ...s } });
      },
    };
  }

  it('por Telegram manda la espera de respuesta y el fallo; los permisos van aparte, con botones', async () => {
    let ahora = 0;
    const f = fuente([sesion({ estado: 'esperando', taskId: 'k1' })]);
    const enviados: string[] = [];
    new TerminalNotifier(ctx, f, async (t) => void enviados.push(t), (id) => (id === 'k1' ? 'Arreglar el login' : null), () => ahora);
    f.emitir('t1', 'activa');
    ahora = 1000;
    f.emitir('t1', 'permiso');
    f.emitir('t1', 'activa');
    ahora = 2000;
    f.emitir('t1', 'permiso'); // mismo aviso a los pocos segundos: no se repite
    ahora = TURNO_LARGO_MS + 5000;
    f.emitir('t1', 'activa');
    f.emitir('t1', 'esperando');
    f.emitir('t1', 'fallida', 1);
    await Promise.resolve();
    expect(enviados).toHaveLength(2);
    expect(enviados[0]).toContain('espera tu respuesta');
    expect(enviados[1]).toContain('ha fallado (código 1)');
    const avisos = avisosPendientes(ctx, new Date(Date.now()));
    expect(avisos.map((a) => [a.tipo, a.terminal, a.piso])).toEqual([
      ['ayuda', 't1', undefined],
      ['terminado', 't1', undefined],
      ['error', 't1', undefined],
    ]);
  });

  it('sin el dato «solo falta el commit», avisa por Telegram solo al cerrarse con éxito', async () => {
    const f = fuente([sesion({ taskId: 'k1' })]);
    const enviados: string[] = [];
    new TerminalNotifier(ctx, f, async (t) => void enviados.push(t), () => 'Arreglar el login', () => 0);
    f.emitir('t1', 'completada', 0);
    f.emitir('t1', 'completada', 0);
    await Promise.resolve();
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toContain('La terminal Web Demo (tarea «Arreglar el login») se ha cerrado al acabar.');
  });

  it('con el dato, avisa una vez cuando solo le falta el commit (y no al cerrarse)', async () => {
    const f = fuente([{ ...sesion(), soloFaltaCommit: false }]);
    const enviados: string[] = [];
    new TerminalNotifier(ctx, f, async (t) => void enviados.push(t), () => null, () => 0);
    f.marcarCommit('t1', true);
    f.marcarCommit('t1', true); // repetido: no vuelve a avisar
    f.emitir('t1', 'esperando');
    f.emitir('t1', 'completada', 0);
    await Promise.resolve();
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toContain('La terminal Web Demo ha terminado la tarea: solo le falta el commit.');
    expect(avisosPendientes(ctx).some((a) => a.texto.includes('solo le falta el commit'))).toBe(true);
    // Si vuelve a trabajar y otra vez solo falta el commit, es otra tarea terminada: se avisa de nuevo.
    f.marcarCommit('t1', false);
    f.marcarCommit('t1', true);
    await Promise.resolve();
    expect(enviados).toHaveLength(2);
  });

  it('con el evento real «progreso» del gestor, avisa una vez al pasar a solo falta el commit', async () => {
    const sesiones = [{ ...sesion(), progreso: { total: 3, completadas: 1, porcentaje: 33, actual: 'x', soloFaltaCommit: false }, soloFaltaCommit: false }];
    let oyente: (ev: TerminalEvent) => void = () => undefined;
    const f = { on: (fn: (ev: TerminalEvent) => void) => ((oyente = fn), () => undefined), state: () => ({ sesiones }) };
    const enviados: string[] = [];
    new TerminalNotifier(ctx, f as never, async (t) => void enviados.push(t), () => null, () => 0);
    const p = { total: 3, completadas: 2, porcentaje: 67, actual: 'Hacer commit', soloFaltaCommit: true };
    oyente({ tipo: 'progreso', sesionId: 't1', progreso: p, soloFaltaCommit: true });
    oyente({ tipo: 'progreso', sesionId: 't1', progreso: p, soloFaltaCommit: true });
    await Promise.resolve();
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toContain('La terminal Web Demo ha terminado la tarea: solo le falta el commit.');
  });

  it('una terminal sin lista de tareas (progreso null) avisa al cerrarse con éxito', async () => {
    const sesiones = [{ ...sesion(), progreso: null, soloFaltaCommit: false }];
    let oyente: (ev: TerminalEvent) => void = () => undefined;
    const f = { on: (fn: (ev: TerminalEvent) => void) => ((oyente = fn), () => undefined), state: () => ({ sesiones }) };
    const enviados: string[] = [];
    new TerminalNotifier(ctx, f as never, async (t) => void enviados.push(t), () => null, () => 0);
    sesiones[0]!.estado = 'completada';
    oyente({ tipo: 'estado', sesionId: 't1', estado: 'completada', exitCode: 0 });
    await Promise.resolve();
    expect(enviados).toHaveLength(1);
  });

  it('una sesión que arranca ya con solo falta el commit no avisa al conectar', async () => {
    const f = fuente([{ ...sesion(), soloFaltaCommit: true }]);
    const enviados: string[] = [];
    new TerminalNotifier(ctx, f, async (t) => void enviados.push(t), () => null, () => 0);
    f.marcarCommit('t1', true);
    await Promise.resolve();
    expect(enviados).toEqual([]);
  });

  it('sin Telegram solo guarda el aviso', () => {
    const f = fuente([sesion()]);
    new TerminalNotifier(ctx, f, null, () => null, () => 0);
    f.emitir('t1', 'fallida', 1);
    expect(avisosPendientes(ctx).map((a) => a.tipo)).toEqual(['error']);
  });
});
