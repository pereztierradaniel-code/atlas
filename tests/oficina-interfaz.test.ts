import { describe, expect, it } from 'vitest';
import type { OfficeFloorState, OfficeWorker } from '../src/shared/oficina';
import { estadoDeEjemplo } from '../src/client/pages/oficina/Oficina';
import { centroDeControl, datosBarra, puedeEscribir, rutaPiso } from '../src/client/pages/oficina/interfaz';

const piso1 = (cambia: (f: OfficeFloorState) => void = () => undefined) => {
  const s = estadoDeEjemplo('cadena', '2026-11-13T09:00:00.000Z');
  cambia(s.floors[0]!);
  return s;
};

describe('centro de control', () => {
  it('lista los 5 pisos de arriba abajo, con los pisos en obras vacíos', () => {
    const filas = centroDeControl(piso1());
    expect(filas.map((f) => f.numero)).toEqual([5, 4, 3, 2, 1]);
    expect(filas[0]!).toMatchObject({ enObras: true, trabajadores: [] });
    expect(filas[4]!.trabajadores.length).toBeGreaterThan(0);
  });

  it('pone primero a quien necesita ayuda y cuenta los estados', () => {
    const s = piso1((f) => {
      const ws = f.actividad!.workers;
      ws[ws.length - 1] = { ...ws[ws.length - 1]!, estado: 'ayuda' } as OfficeWorker;
    });
    const fila = centroDeControl(s)[4]!;
    expect(fila.trabajadores[0]!.estado).toBe('ayuda');
    const total = Object.values(fila.cuenta).reduce((a, b) => a + b, 0);
    expect(total).toBe(fila.trabajadores.length);
    expect(fila.cuenta.ayuda).toBeGreaterThanOrEqual(1);
  });
});

describe('barra de progreso', () => {
  const ahora = new Date(2026, 10, 13, 9, 5);

  it('muestra piso, proyecto, tarea, progreso y hora', () => {
    const b = datosBarra(piso1().floors[0]!, ahora);
    expect(b).toMatchObject({ piso: 'Piso 1', proyecto: 'Investigación', hora: '09:05' });
    expect(b.fase.startsWith('Ideas de negocio')).toBe(true);
    expect(b.progreso).toBeGreaterThan(0);
  });

  it('sin tarea la barra va vacía y dice «Piso apagado»; en obras, «En obras»', () => {
    const apagado = estadoDeEjemplo('apagado').floors[0]!;
    expect(datosBarra(apagado, ahora)).toMatchObject({ progreso: 0, fase: 'Piso apagado' });
    const obras = estadoDeEjemplo('apagado').floors[1]!;
    expect(datosBarra(obras, ahora)).toMatchObject({ fase: 'En obras', proyecto: 'Sin proyecto', progreso: 0 });
  });

  it('limita el progreso a 0-100 y avisa si alguien necesita ayuda', () => {
    const s = piso1((f) => {
      f.actividad!.progreso = 140;
      f.actividad!.workers[0] = { ...f.actividad!.workers[0]!, estado: 'ayuda' };
    });
    expect(datosBarra(s.floors[0]!, ahora)).toMatchObject({ progreso: 100, ayuda: true });
  });
});

describe('chat del piso', () => {
  it('codifica el id del piso en la ruta', () => {
    expect(rutaPiso('startup', 'chat')).toBe('/api/oficina/startup/chat');
    expect(rutaPiso('a/../b', 'stop')).toBe('/api/oficina/a%2F..%2Fb/stop');
  });

  it('no deja escribir en ejemplos, pisos en obras ni durante la demostración', () => {
    const s = piso1((f) => {
      f.actividad!.demo = false;
    });
    expect(puedeEscribir(s.floors[0]!, false)).toBe(true);
    expect(puedeEscribir(s.floors[0]!, true)).toBe(false);
    expect(puedeEscribir(s.floors[1]!, false)).toBe(false);
    s.floors[0]!.actividad!.demo = true;
    expect(puedeEscribir(s.floors[0]!, false)).toBe(false);
  });
});
