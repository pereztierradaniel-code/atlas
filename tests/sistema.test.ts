import { describe, expect, it } from 'vitest';
import { filasSistema, type SistemaEstado } from '../src/shared/sistema';
import { LectorSistema, leerGrafica, leerLento, usoCpu, type PiezasSistema } from '../src/server/sistema';

const GB = 1024 ** 3;
const estado = (x: Partial<SistemaEstado> = {}): SistemaEstado => ({
  cpu: 30,
  memoria: { usada: 8 * GB, total: 16 * GB },
  grafica: { uso: 10, temp: 50 },
  disco: { libre: 43 * GB, total: 475 * GB },
  bateria: { pct: 100, enchufado: true },
  pesado: { nombre: 'chrome', bytes: 2.1 * GB },
  ...x,
});
const fila = (s: SistemaEstado | null, id: string) => filasSistema(s).find((f) => f.id === id)!;

describe('filas del panel Portátil', () => {
  it('enseña cada dato con su unidad', () => {
    expect(filasSistema(estado()).map((f) => f.valor)).toEqual(['30%', '8,0 / 16 GB', '10% · 50 °C', '43 GB libres', '100% · enchufado', 'chrome · 2,1 GB']);
    expect(fila(estado(), 'memoria').pct).toBe(50);
  });

  it('lo que no se sabe sale con raya y sin barra', () => {
    const vacio = { cpu: null, memoria: null, grafica: null, disco: null, bateria: null, pesado: null };
    for (const s of [null, vacio]) for (const f of filasSistema(s)) expect(f).toMatchObject({ valor: '—', pct: null, nivel: 'ok' });
  });

  it('avisa por carga, temperatura, disco y batería', () => {
    expect(fila(estado({ cpu: 85 }), 'cpu').nivel).toBe('aviso');
    expect(fila(estado({ cpu: 97 }), 'cpu').nivel).toBe('mal');
    expect(fila(estado({ grafica: { uso: 99, temp: 60 } }), 'grafica').nivel).toBe('ok');
    expect(fila(estado({ grafica: { uso: 5, temp: 90 } }), 'grafica').nivel).toBe('mal');
    expect(fila(estado({ disco: { libre: 20 * GB, total: 475 * GB } }), 'disco').nivel).toBe('aviso');
    expect(fila(estado({ disco: { libre: 5 * GB, total: 475 * GB } }), 'disco').nivel).toBe('mal');
    expect(fila(estado({ bateria: { pct: 8, enchufado: false } }), 'bateria').nivel).toBe('mal');
    expect(fila(estado({ bateria: { pct: 8, enchufado: true } }), 'bateria').nivel).toBe('ok');
  });
});

describe('lectura del portátil', () => {
  it('calcula el uso del procesador entre dos muestras', () => {
    expect(usoCpu({ libre: 100, total: 200 }, { libre: 125, total: 300 })).toBe(75);
    expect(usoCpu({ libre: 100, total: 200 }, { libre: 100, total: 200 })).toBeNull();
  });

  it('entiende nvidia-smi y descarta lo que no son cifras', () => {
    expect(leerGrafica('12, 47\r\n')).toEqual({ uso: 12, temp: 47 });
    expect(leerGrafica('0, 46.60\n')).toEqual({ uso: 0, temp: 47 });
    expect(leerGrafica('[N/A], [N/A]')).toBeNull();
    expect(leerGrafica('')).toBeNull();
  });

  it('entiende batería y procesos, aunque falte una parte', () => {
    expect(leerLento('{"b":{"p":80,"s":1},"n":"chrome","m":1000}')).toEqual({ bateria: { pct: 80, enchufado: false }, pesado: { nombre: 'chrome', bytes: 1000 } });
    expect(leerLento('{"b":null,"n":null,"m":null}')).toEqual({ bateria: null, pesado: null });
    expect(leerLento('error')).toEqual({ bateria: null, pesado: null });
  });

  function piezas() {
    let t = 0;
    let total = 0;
    const llamadas: string[] = [];
    const p: PiezasSistema = {
      ahora: () => t,
      cpu: () => ({ libre: (total += 100) / 2, total }),
      memoria: () => ({ libre: 4, total: 16 }),
      disco: async () => ({ libre: 5, total: 10 }),
      ejecutar: async (exe) => {
        llamadas.push(exe);
        return exe === 'nvidia-smi' ? '5, 40' : '{"b":{"p":90,"s":2},"n":"node","m":7}';
      },
      esperar: async () => undefined,
    };
    return { p, llamadas, pasar: (ms: number) => (t += ms) };
  }

  it('varias pantallas a la vez comparten una sola lectura', async () => {
    const { p, llamadas, pasar } = piezas();
    const l = new LectorSistema(p);
    const [a, b] = await Promise.all([l.leer(), l.leer()]);
    expect(a).toBe(b);
    expect(a).toMatchObject({ cpu: 50, memoria: { usada: 12, total: 16 }, grafica: { uso: 5, temp: 40 } });
    pasar(5000);
    expect(await l.leer()).toMatchObject({ bateria: { pct: 90, enchufado: true }, pesado: { nombre: 'node', bytes: 7 } });
    expect(llamadas.filter((x) => x === 'nvidia-smi')).toHaveLength(2);
    expect(llamadas.filter((x) => x !== 'nvidia-smi')).toHaveLength(1);
    pasar(60_000);
    await l.leer();
    expect(llamadas.filter((x) => x !== 'nvidia-smi')).toHaveLength(2);
  });

  it('si algo falla, el resto sigue', async () => {
    const { p } = piezas();
    const l = new LectorSistema({ ...p, ejecutar: async () => Promise.reject(new Error('no está')), disco: async () => Promise.reject(new Error('x')) });
    expect(await l.leer()).toMatchObject({ cpu: 50, grafica: null, disco: null, bateria: null });
  });
});
