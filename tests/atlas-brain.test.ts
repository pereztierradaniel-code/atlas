import { describe, expect, it } from 'vitest';
import { generateBrain } from '../src/client/pages/atlas/brainGeometry';

describe('generateBrain', () => {
  const brain = generateBrain({ seed: 7 });
  const P = (i: number) => brain.positions[i] as number;
  const E = (i: number) => brain.edges[i] as number;

  it('con la densidad por defecto genera entre 6.000 y 7.000 nodos', () => {
    expect(brain.count).toBeGreaterThanOrEqual(6000);
    expect(brain.count).toBeLessThanOrEqual(7000);
    expect(brain.edges.length / 2).toBeGreaterThan(9500);
    expect(brain.edges.length / 2).toBeLessThan(12000);
  });

  it('solo hay corteza (grupo 0) e interior (grupo 1): sin cerebelo ni tronco', () => {
    const groups = new Set(Array.from(brain.groups));
    expect([...groups].sort()).toEqual([0, 1]);
  });

  it('es determinista con la misma semilla', () => {
    const again = generateBrain({ seed: 7 });
    expect(again.count).toBe(brain.count);
    expect(again.edges.length).toBe(brain.edges.length);
    expect(again.local).toBe(brain.local);
    expect(Array.from(again.positions)).toEqual(Array.from(brain.positions));
    expect(Array.from(again.edges)).toEqual(Array.from(brain.edges));
  });

  it('mas densidad da mas nodos y menos, menos', () => {
    expect(generateBrain({ seed: 7, density: 2 }).count).toBeGreaterThan(brain.count);
    expect(generateBrain({ seed: 7, density: 0.5 }).count).toBeLessThan(brain.count);
  });

  it('la forma tiene proporciones de cerebro: mas largo que ancho y mas ancho que alto', () => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < brain.count; i++) {
      if (brain.groups[i] !== 0) continue;
      const x = P(i * 3), y = P(i * 3 + 1), z = P(i * 3 + 2);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    const w = maxX - minX, h = maxY - minY, l = maxZ - minZ;
    expect(l).toBeGreaterThan(w);
    expect(w).toBeGreaterThan(h);
  });

  it('ningun nodo queda por debajo del lobulo temporal (no hay tronco bajo la linea media)', () => {
    let minY = Infinity;
    for (let i = 0; i < brain.count; i++) {
      const x = P(i * 3), y = P(i * 3 + 1);
      minY = Math.min(minY, y);
      // Lo que asoma por abajo es el lobulo temporal, que esta a los lados, nunca en el centro.
      if (y < -0.53) expect(Math.abs(x)).toBeGreaterThan(0.2);
    }
    expect(minY).toBeGreaterThan(-0.7);
  });

  it('las conexiones son validas, sin duplicados ni bucles', () => {
    expect(brain.edges.length % 2).toBe(0);
    expect(brain.edges.length / 2).toBeGreaterThan(brain.count);
    const seen = new Set<number>();
    for (let e = 0; e < brain.edges.length; e += 2) {
      const a = E(e), b = E(e + 1);
      expect(a).not.toBe(b);
      expect(a).toBeLessThan(brain.count);
      expect(b).toBeLessThan(brain.count);
      const key = Math.min(a, b) * 100000 + Math.max(a, b);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('las fibras largas empiezan en local y hay unas 200', () => {
    expect(brain.local % 2).toBe(0);
    const long = (brain.edges.length - brain.local) / 2;
    expect(long).toBeGreaterThan(150);
    expect(long).toBeLessThan(230);
  });

  it('cada nodo tiene un brillo entre 0 y 1', () => {
    expect(brain.bright.length).toBe(brain.count);
    for (const b of brain.bright) {
      expect(b).toBeGreaterThan(0);
      expect(b).toBeLessThanOrEqual(1);
    }
  });

  it('hay nodos principales marcados', () => {
    expect(brain.hubs.length).toBeGreaterThan(50);
  });
});

describe('destello rojo del núcleo', () => {
  it('recorre el cerebro de punta a punta saltando solo por conexiones reales y sin repetir nodos', async () => {
    const { buildAdjacency, sparkPath } = await import('../src/client/pages/atlas/BrainCore');
    const { generateBrain } = await import('../src/client/pages/atlas/brainGeometry');
    const b = generateBrain({ seed: 7, density: 0.3 });
    const adj = buildAdjacency(b.count, b.edges);
    const edges = new Set<string>();
    for (let i = 0; i < b.edges.length; i += 2) {
      const x = b.edges[i]!, y = b.edges[i + 1]!;
      edges.add(`${Math.min(x, y)}-${Math.max(x, y)}`);
    }
    let s = 3;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const path = sparkPath(b.positions, b.count, adj, rnd);
    expect(path.length).toBeGreaterThan(20);
    expect(new Set(path).size).toBe(path.length);
    for (let i = 1; i < path.length; i++) expect(edges.has(`${Math.min(path[i - 1]!, path[i]!)}-${Math.max(path[i - 1]!, path[i]!)}`)).toBe(true);
    // Cruza: la distancia entre los puntos más alejados del camino supera el radio del cerebro.
    let far = 0;
    const p = (i: number) => [b.positions[i * 3]!, b.positions[i * 3 + 1]!, b.positions[i * 3 + 2]!];
    for (const i of path) for (const j of [path[0]!, path.at(-1)!]) far = Math.max(far, Math.hypot(...p(i).map((v, k) => v - p(j)[k]!)));
    expect(far).toBeGreaterThan(1.2);
  });
});
