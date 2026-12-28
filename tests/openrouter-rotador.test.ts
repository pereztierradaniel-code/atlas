import { describe, expect, it } from 'vitest';
import { AlmacenMemoria } from '../src/server/openrouter/almacen';
import { ErrorOpenRouter } from '../src/server/openrouter/cliente';
import { Rotador, mensajeCuotaDiaria, type AvisoRotador } from '../src/server/openrouter/rotador';

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 21, 10, 0, 0);

function montar(modelos = ['A', 'B', 'C']) {
  const reloj = { t: T0 };
  const almacen = new AlmacenMemoria();
  const avisos: AvisoRotador[] = [];
  const rot = new Rotador(() => modelos, almacen, { ahora: () => reloj.t, alAvisar: (a) => avisos.push(a) });
  return { reloj, almacen, avisos, rot };
}

const cuota = (limites = {}) => ({ ok: false as const, error: { tipo: 'cuota-modelo' as const, mensaje: 'rate-limited upstream', limites } });

describe('openrouter-rotador', () => {
  it('un 429 en A pasa a B y queda registrado con el motivo; B con 429 pasa a C', () => {
    const { rot, almacen } = montar();
    expect(rot.elegir()).toBe('A');
    expect(rot.informar('A', cuota())).toBe('siguiente');
    expect(rot.elegir()).toBe('B');
    expect(almacen.cambios()[0]).toMatchObject({ de: 'A', a: 'B', motivo: 'rate-limited upstream' });
    rot.informar('B', cuota());
    expect(rot.elegir()).toBe('C');
    expect(almacen.cambios()[1]).toMatchObject({ de: 'B', a: 'C' });
  });

  it('al pasar la espera vuelve a A (recuperación perezosa)', () => {
    const { rot, reloj } = montar();
    rot.informar('A', cuota());
    expect(rot.elegir()).toBe('B');
    reloj.t += 59_000;
    expect(rot.elegir()).toBe('B');
    reloj.t += 2_000;
    expect(rot.elegir()).toBe('A');
  });

  it('la espera crece 1, 5, 15, 60, 180 y 360 min como máximo', () => {
    const { rot, reloj } = montar(['A']);
    const esperas: number[] = [];
    for (let i = 0; i < 7; i++) {
      rot.informar('A', cuota());
      const hasta = rot.estado().modelos[0]!.hasta!;
      esperas.push((hasta - reloj.t) / MIN);
      reloj.t = hasta;
    }
    expect(esperas).toEqual([1, 5, 15, 60, 180, 360, 360]);
  });

  it('usa la cabecera de reinicio si existe', () => {
    const { rot, reloj } = montar();
    rot.informar('A', cuota({ reinicioMs: reloj.t + 30_000 }));
    expect(rot.estado().modelos[0]!.hasta).toBe(reloj.t + 30_000);
  });

  it('un éxito reinicia el contador de avisos', () => {
    const { rot, reloj } = montar(['A']);
    rot.informar('A', cuota());
    reloj.t += 2 * MIN;
    rot.informar('A', { ok: true, latenciaMs: 100 });
    rot.informar('A', cuota());
    expect((rot.estado().modelos[0]!.hasta! - reloj.t) / MIN).toBe(1);
  });

  it('un error de red no enfría el modelo', () => {
    const { rot } = montar();
    expect(rot.informar('A', { ok: false, error: { tipo: 'red' } })).toBe('red');
    expect(rot.elegir()).toBe('A');
    expect(rot.estado().modelos[0]!.estado).toBe('disponible');
  });

  it('la cuota diaria de la cuenta pausa todo, da la hora de reinicio y avisa', () => {
    const { rot, reloj, avisos } = montar();
    expect(rot.informar('A', { ok: false, error: { tipo: 'cuota-diaria-cuenta' } })).toBe('pausa');
    const medianoche = Date.UTC(2026, 10, 22);
    expect(rot.pausadoHasta()).toBe(medianoche);
    expect(rot.elegir()).toBeNull();
    expect(avisos).toEqual([{ tipo: 'cuota.agotada', hasta: medianoche, mensaje: mensajeCuotaDiaria(medianoche) }]);
    expect(avisos[0]!.mensaje).toMatch(/^Se ha agotado la cuota diaria gratuita de OpenRouter de tu cuenta; vuelve a estar disponible hacia las \d\d:\d\d\.$/);
    reloj.t = medianoche + 1;
    expect(rot.elegir()).toBe('A');
  });

  it('con la cabecera de reinicio la pausa dura hasta esa hora', () => {
    const { rot, reloj } = montar();
    rot.informar('A', { ok: false, error: { tipo: 'cuota-diaria-cuenta', limites: { reinicioMs: reloj.t + 5 * MIN } } });
    expect(rot.pausadoHasta()).toBe(reloj.t + 5 * MIN);
  });

  it('ejecutar rota entre modelos hasta que uno responde', async () => {
    const { rot } = montar();
    const usados: string[] = [];
    const r = await rot.ejecutar(async (modelo) => {
      usados.push(modelo);
      if (modelo !== 'C') throw new ErrorOpenRouter('cuota-modelo', 'rate-limited upstream', 429);
      return 'hecho';
    });
    expect(usados).toEqual(['A', 'B', 'C']);
    expect(r).toEqual({ modelo: 'C', valor: 'hecho' });
  });

  it('ejecutar reintenta una vez en el mismo modelo ante un fallo de red y luego pasa al siguiente sin enfriar', async () => {
    const { rot } = montar();
    const usados: string[] = [];
    const r = await rot.ejecutar(async (modelo) => {
      usados.push(modelo);
      if (modelo === 'A') throw new ErrorOpenRouter('red', 'ECONNRESET');
      return 'ok';
    });
    expect(usados).toEqual(['A', 'A', 'B']);
    expect(r.modelo).toBe('B');
    expect(rot.estado().modelos[0]!.estado).toBe('disponible');
  });

  it('con todos agotados termina en 5 intentos o menos (sin bucle)', async () => {
    const { rot } = montar(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    let llamadas = 0;
    await expect(
      rot.ejecutar(async () => {
        llamadas++;
        throw new ErrorOpenRouter('cuota-modelo', 'rate-limited upstream', 429);
      }),
    ).rejects.toThrow(/ningún modelo gratuito/);
    expect(llamadas).toBe(5);
    // Con tres modelos se agotan en 3.
    const otro = montar();
    let n = 0;
    await expect(otro.rot.ejecutar(async () => { n++; throw new ErrorOpenRouter('cuota-modelo', 'x', 429); })).rejects.toBeInstanceOf(ErrorOpenRouter);
    expect(n).toBe(3);
  });

  it('fallos de red permanentes también terminan', async () => {
    const { rot } = montar();
    let n = 0;
    await expect(rot.ejecutar(async () => { n++; throw new ErrorOpenRouter('red', 'caído'); })).rejects.toBeInstanceOf(ErrorOpenRouter);
    expect(n).toBeLessThanOrEqual(5);
  });

  it('ejecutar con la cuota diaria agotada se detiene con el mensaje y deja la cuenta pausada', async () => {
    const { rot, avisos } = montar();
    let n = 0;
    await expect(
      rot.ejecutar(async () => {
        n++;
        throw new ErrorOpenRouter('cuota-diaria-cuenta', 'free-models-per-day', 429);
      }),
    ).rejects.toMatchObject({ tipo: 'cuota-diaria-cuenta', message: expect.stringContaining('cuota diaria gratuita') });
    expect(n).toBe(1);
    expect(avisos).toHaveLength(1);
    await expect(rot.ejecutar(async () => 'no debe llamarse')).rejects.toMatchObject({ tipo: 'cuota-diaria-cuenta' });
  });

  it('sin crédito corta de inmediato y el contexto salta al siguiente sin enfriar', async () => {
    const a = montar();
    await expect(a.rot.ejecutar(async () => { throw new ErrorOpenRouter('sin-credito', 'x', 402); })).rejects.toMatchObject({ tipo: 'sin-credito' });
    const b = montar();
    const usados: string[] = [];
    const r = await b.rot.ejecutar(async (m) => {
      usados.push(m);
      if (m === 'A') throw new ErrorOpenRouter('contexto', 'largo', 400);
      return 1;
    });
    expect(usados).toEqual(['A', 'B']);
    expect(r.modelo).toBe('B');
    expect(b.rot.elegir()).toBe('A');
  });

  it('respeta el límite de 90 s por mensaje', async () => {
    const { rot, reloj } = montar();
    let n = 0;
    await expect(
      rot.ejecutar(async () => {
        n++;
        reloj.t += 100_000;
        throw new ErrorOpenRouter('red', 'lento');
      }),
    ).rejects.toBeInstanceOf(ErrorOpenRouter);
    expect(n).toBe(1);
  });

  it('impone el plazo aunque la llamada no termine nunca (cuenta como red, sin colgarse)', async () => {
    const rot = new Rotador(() => ['A', 'B'], new AlmacenMemoria(), { maxMs: 50 });
    const llamados: string[] = [];
    await expect(
      rot.ejecutar((modelo) => {
        llamados.push(modelo);
        return new Promise<never>(() => {});
      }),
    ).rejects.toBeInstanceOf(ErrorOpenRouter);
    expect(llamados).toEqual(['A']);
  });

  it('guarda estadísticas por modelo', () => {
    const { rot, almacen } = montar();
    rot.informar('A', { ok: true, latenciaMs: 400 });
    rot.informar('A', cuota());
    expect(almacen.leerStats()).toEqual([{ modelo: 'A', exitos: 1, fallos: 1, cuotas: 1, latenciaTotalMs: 400 }]);
  });

  it('el sondeo: 1 por modelo cada hora y nunca con la cuota por debajo del 20 %', () => {
    const { rot, reloj } = montar();
    expect(rot.permiteSondeo('A', 0.1)).toBe(false);
    expect(rot.permiteSondeo('A', 0.5)).toBe(true);
    expect(rot.permiteSondeo('A', 0.5)).toBe(false);
    expect(rot.permiteSondeo('B')).toBe(true);
    reloj.t += 61 * MIN;
    expect(rot.permiteSondeo('A', 0.5)).toBe(true);
  });
});
