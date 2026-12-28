import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuardadoAgrupado } from '../src/client/pages/terminales/guardadoRedes';

/** Envío falso que se resuelve a mano, para decidir en qué orden «llegan» las respuestas. */
function envios() {
  const llamadas: { id: string; resolver: () => void; fallar: (e: Error) => void }[] = [];
  const enviar = (id: string) => new Promise<void>((resolver, fallar) => llamadas.push({ id, resolver, fallar }));
  return { llamadas, enviar };
}

describe('GuardadoAgrupado', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('junta los cambios seguidos de una red en un solo envío', async () => {
    const { llamadas, enviar } = envios();
    const g = new GuardadoAgrupado(enviar, 350, () => {});
    g.programar('a');
    vi.advanceTimersByTime(200);
    g.programar('a');
    vi.advanceTimersByTime(349);
    expect(llamadas).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(llamadas.map((l) => l.id)).toEqual(['a']);
  });

  it('no manda el segundo guardado de una red hasta que termina el primero (no se cruzan)', async () => {
    const { llamadas, enviar } = envios();
    const g = new GuardadoAgrupado(enviar, 350, () => {});
    g.programar('a');
    await vi.advanceTimersByTimeAsync(350);
    g.programar('a');
    await vi.advanceTimersByTimeAsync(350);
    expect(llamadas).toHaveLength(1);
    llamadas[0]!.resolver();
    await vi.advanceTimersByTimeAsync(0);
    expect(llamadas).toHaveLength(2);
  });

  it('una red está «pendiente» mientras espera o mientras su guardado va de camino', async () => {
    const { llamadas, enviar } = envios();
    const g = new GuardadoAgrupado(enviar, 350, () => {});
    expect(g.pendiente('a')).toBe(false);
    g.programar('a');
    expect(g.pendiente('a')).toBe(true);
    await vi.advanceTimersByTimeAsync(350);
    expect(g.pendiente('a')).toBe(true);
    llamadas[0]!.resolver();
    await vi.advanceTimersByTimeAsync(0);
    expect(g.pendiente('a')).toBe(false);
    expect(g.pendiente('b')).toBe(false);
  });

  it('vaciar manda ya lo que esperaba y avisa cuando ha llegado', async () => {
    const { llamadas, enviar } = envios();
    const g = new GuardadoAgrupado(enviar, 350, () => {});
    g.programar('a');
    let hecho = false;
    void g.vaciar('a').then(() => (hecho = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(llamadas).toHaveLength(1);
    expect(hecho).toBe(false);
    llamadas[0]!.resolver();
    await vi.advanceTimersByTimeAsync(0);
    expect(hecho).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(llamadas).toHaveLength(1);
  });

  it('descartar cancela lo que esperaba, dice si había algo y espera al envío en camino', async () => {
    const { llamadas, enviar } = envios();
    const g = new GuardadoAgrupado(enviar, 350, () => {});
    g.programar('a');
    await vi.advanceTimersByTimeAsync(350);
    g.programar('a');
    let habia: boolean | null = null;
    void g.descartar('a').then((v) => (habia = v));
    await vi.advanceTimersByTimeAsync(1000);
    expect(habia).toBeNull(); // el primero sigue de camino
    llamadas[0]!.resolver();
    await vi.advanceTimersByTimeAsync(0);
    expect(habia).toBe(true);
    expect(llamadas).toHaveLength(1);
    expect(await g.descartar('a')).toBe(false);
  });

  it('un guardado que falla avisa con el id y no bloquea los siguientes', async () => {
    const { llamadas, enviar } = envios();
    const errores: string[] = [];
    const g = new GuardadoAgrupado(enviar, 350, (id, e) => errores.push(`${id}: ${e.message}`));
    g.programar('a');
    await vi.advanceTimersByTimeAsync(350);
    llamadas[0]!.fallar(new Error('sin red'));
    await vi.advanceTimersByTimeAsync(0);
    expect(errores).toEqual(['a: sin red']);
    g.programar('a');
    await vi.advanceTimersByTimeAsync(350);
    expect(llamadas).toHaveLength(2);
  });

  it('idsEsperando da las redes con cambios aún sin mandar (para enviarlos al cerrar la ventana)', async () => {
    const { enviar } = envios();
    const g = new GuardadoAgrupado(enviar, 350, () => {});
    g.programar('a');
    g.programar('b');
    await vi.advanceTimersByTimeAsync(350);
    g.programar('c');
    expect(g.idsEsperando()).toEqual(['c']);
  });
});
