import { describe, expect, it } from 'vitest';
import {
  actividadOficina,
  aristasVecinas,
  avanzarRueda,
  esferaFibonacci,
  posicionesOficinas,
  progresoArrastre,
  puntoBezier,
  soltarPase,
  tonoEstado,
} from '../src/client/pages/atlas/business/escena';

const len = (x: number, y: number, z: number) => Math.hypot(x, y, z);

describe('businessOS · geometría del núcleo', () => {
  it('reparte los nodos sobre la esfera, con radio casi constante', () => {
    const pos = esferaFibonacci(400, 1.25);
    expect(pos.length).toBe(1200);
    for (let i = 0; i < 400; i++) {
      const r = len(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
      expect(r).toBeGreaterThan(1.2);
      expect(r).toBeLessThan(1.32);
    }
  });

  it('es determinista (misma semilla, misma esfera)', () => {
    expect(Array.from(esferaFibonacci(50, 1))).toEqual(Array.from(esferaFibonacci(50, 1)));
  });

  it('une cada nodo con sus vecinos sin repetir aristas', () => {
    const pos = esferaFibonacci(200, 1);
    const ed = aristasVecinas(pos, 3);
    expect(ed.length % 2).toBe(0);
    const vistos = new Set<string>();
    for (let i = 0; i < ed.length; i += 2) {
      const a = ed[i]!;
      const b = ed[i + 1]!;
      expect(a).not.toBe(b);
      const k = a < b ? `${a}-${b}` : `${b}-${a}`;
      expect(vistos.has(k)).toBe(false);
      vistos.add(k);
    }
    // Cada nodo tiene al menos una conexión.
    const grado = new Uint16Array(200);
    for (const i of ed) grado[i]!++;
    expect(Math.min(...grado)).toBeGreaterThan(0);
  });

  it('la curva de Bézier empieza y acaba en sus extremos y se abomba hacia fuera', () => {
    const a = [1, 0, 0] as const;
    const c = [2.4, 1.6, 0] as const;
    const b = [2, 0.4, 0] as const;
    expect(puntoBezier(a, c, b, 0)).toEqual([1, 0, 0]);
    expect(puntoBezier(a, c, b, 1)).toEqual([2, 0.4, 0]);
    const m = puntoBezier(a, c, b, 0.5);
    expect(m[1]).toBeGreaterThan(0.2); // por encima de la recta
  });

  it('coloca las oficinas fuera de la esfera y la primera arriba a la derecha', () => {
    for (const n of [1, 2, 3, 5]) {
      const ps = posicionesOficinas(n);
      expect(ps).toHaveLength(n);
      for (const p of ps) expect(len(...p)).toBeGreaterThan(1.7);
    }
    const [p] = posicionesOficinas(1);
    expect(p![0]).toBeGreaterThan(0);
    expect(p![1]).toBeGreaterThan(0);
    expect(p![2]).toBeGreaterThan(0); // hacia la cámara, para que no quede detrás
  });

  it('separa las oficinas entre sí', () => {
    const ps = posicionesOficinas(4);
    for (let i = 0; i < ps.length; i++)
      for (let j = i + 1; j < ps.length; j++) {
        const [a, b] = [ps[i]!, ps[j]!];
        expect(len(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(1);
      }
  });
});

describe('businessOS · estado de los agentes', () => {
  it('da un tono a cada estado', () => {
    expect(tonoEstado('trabajando')).toBe('ok');
    expect(tonoEstado('esperando')).toBe('warn');
    expect(tonoEstado('ayuda')).toBe('warn');
    expect(tonoEstado('error')).toBe('bad');
    expect(tonoEstado('descansando')).toBe('idle');
    expect(tonoEstado('terminado')).toBe('hi');
  });

  it('mide la actividad de una oficina entre 0 y 1', () => {
    expect(actividadOficina([])).toBe(0);
    expect(actividadOficina(['trabajando', 'descansando'])).toBe(0.5);
    expect(actividadOficina(['trabajando', 'trabajando'])).toBe(1);
    expect(actividadOficina(['esperando', 'descansando'])).toBeGreaterThan(0);
  });
});

describe('businessOS · gesto de paso', () => {
  it('arrastrar desde el borde hasta el centro completa el paso', () => {
    expect(progresoArrastre({ x0: 10, x: 10, ancho: 1920, entrando: true, base: 0 })).toBe(0);
    expect(progresoArrastre({ x0: 10, x: 960, ancho: 1920, entrando: true, base: 0 })).toBe(1);
    expect(progresoArrastre({ x0: 10, x: 485, ancho: 1920, entrando: true, base: 0 })).toBeCloseTo(0.5, 1);
    // Más allá del centro no pasa de 1, ni vuelve por debajo de 0.
    expect(progresoArrastre({ x0: 10, x: 1900, ancho: 1920, entrando: true, base: 0 })).toBe(1);
    expect(progresoArrastre({ x0: 300, x: 0, ancho: 1920, entrando: true, base: 0 })).toBe(0);
  });

  it('arrastrar de derecha a izquierda vuelve a Atlas', () => {
    expect(progresoArrastre({ x0: 1900, x: 1900, ancho: 1920, entrando: false, base: 1 })).toBe(1);
    expect(progresoArrastre({ x0: 1900, x: 960, ancho: 1920, entrando: false, base: 1 })).toBe(0);
  });

  it('al soltar decide por distancia y por velocidad', () => {
    expect(soltarPase(0.2, 0, 0)).toBe(0);
    expect(soltarPase(0.4, 0, 0)).toBe(1);
    expect(soltarPase(0.15, 1.2, 0)).toBe(1); // lanzamiento rápido hacia dentro
    expect(soltarPase(0.85, 0, 1)).toBe(1);
    expect(soltarPase(0.6, 0, 1)).toBe(0);
    expect(soltarPase(0.9, -1.2, 1)).toBe(0); // lanzamiento rápido hacia fuera
  });

  it('el deslizamiento con dos dedos avanza con deltaX negativo y retrocede con positivo', () => {
    expect(avanzarRueda(0, -200, 1920)).toBeGreaterThan(0);
    expect(avanzarRueda(1, 200, 1920)).toBeLessThan(1);
    expect(avanzarRueda(0, 200, 1920)).toBe(0);
    expect(avanzarRueda(1, -5000, 1920)).toBe(1);
  });
});
