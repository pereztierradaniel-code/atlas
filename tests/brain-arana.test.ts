import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { seeded, type GraphNote } from '../src/client/pages/brain/graph';
import { ALCANCE, Marcha } from '../src/client/pages/brain/arana/marcha';
import { Terreno, firmaDe } from '../src/client/pages/brain/arana/terreno';

// Pantalla de la araña: el terreno (una nebulosa por proyecto o carpeta) y la marcha (pies plantados, IK).

const note = (path: string, words = 600, links: string[] = []): GraphNote => ({
  path,
  title: path.replace(/^.*\//, '').replace(/\.md$/, ''),
  folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  mtime: '2026-11-01T00:00:00.000Z',
  words,
  heads: [],
  links,
});
const folder = (name: string, count = 3, words = 600) => Array.from({ length: count }, (_, i) => note(`${name}/N${i}.md`, words));
const base = [
  note('Memoria/Indice.md', 900, ['Sistema/Uno/N1.md', 'NoExiste.md']),
  ...folder('Memoria', 4),
  ...folder('Tareas'),
  ...folder('Sistema/Uno', 5, 4000),
  ...folder('Sistema/Dos', 6),
  ...folder('Sistema/Tres', 3, 9000),
  ...folder('Empresa/Webs/Cuatro'),
  ...folder('Personal/Cinco', 12),
  ...folder('Personal/Seis'),
];
const pasos = (m: Marcha, seg: number, cada?: () => void) => {
  for (let i = 0; i < seg * 40; i++) {
    m.actualizar(1 / 40);
    cada?.();
  }
};

/** Todas conectadas (sin islas) y ninguna encima de otra. */
function comprobarPegadas(t: Terreno) {
  const dist = (a: { x: number; z: number; r: number }, b: { x: number; z: number; r: number }) => Math.hypot(a.x - b.x, a.z - b.z) / (a.r + b.r);
  const vistas = new Set([t.zonas[0]!]);
  for (const a of vistas) for (const b of t.zonas) if (dist(a, b) < 0.98) vistas.add(b);
  expect(vistas.size).toBe(t.zonas.length);
  for (const a of t.zonas) for (const b of t.zonas) if (a !== b) expect(dist(a, b)).toBeGreaterThan(0.59);
}

describe('terreno', () => {
  it('sale igual con las mismas notas', () => {
    const a = new Terreno(base);
    const b = new Terreno(base);
    expect(a.disposicion()).toEqual(b.disposicion());
    expect(a.notas.map((n) => n.pos.toArray())).toEqual(b.notas.map((n) => n.pos.toArray()));
  });

  it('las estructuras quedan pegadas y una carpeta nueva no mueve las demás', () => {
    const antes = new Terreno(base);
    const despues = new Terreno([...base, ...folder('Sistema/Nueva', 4)], antes.disposicion());
    comprobarPegadas(despues);
    const d = despues.disposicion();
    for (const [k, v] of Object.entries(antes.disposicion())) expect(d[k]).toEqual(v);
    expect(d['Sistema/Nueva']).toBeDefined();
  });

  it('ignora una disposición guardada estropeada', () => {
    const t = new Terreno(base, { Memoria: { x: Number.NaN, z: 0, y: 0 }, Tareas: null } as never);
    expect(t.notas.every((n) => n.pos.toArray().every(Number.isFinite))).toBe(true);
  });

  it('todas las notas están sobre su estructura y solo guarda enlaces que existen', () => {
    const t = new Terreno(base);
    expect(t.notas).toHaveLength(base.length);
    for (const n of t.notas) expect(t.zonaEn(n.pos.x, n.pos.z), n.path).toBe(n.zona);
    expect(t.nota('Memoria/Indice.md')!.enlaces.map((e) => e.path)).toEqual(['Sistema/Uno/N1.md']);
  });

  it('una carpeta que vuelve no se coloca encima de la que ocupó su hueco', () => {
    const antes = new Terreno(base);
    const sin = new Terreno(base.filter((n) => !n.path.startsWith('Sistema/Dos/')), antes.disposicion(), antes);
    const otra = new Terreno([...base, ...folder('Sistema/Otra')], { ...antes.disposicion(), 'Sistema/Otra': antes.disposicion()['Sistema/Dos']! }, undefined);
    comprobarPegadas(otra);
    const vuelve = new Terreno(base, { ...sin.disposicion(), 'Sistema/Dos': sin.disposicion()['Sistema/Uno']! }, sin);
    comprobarPegadas(vuelve);
    expect(vuelve.disposicion()['Sistema/Uno']).toEqual(sin.disposicion()['Sistema/Uno']);
  });

  it('crear o borrar una nota no mueve las demás', () => {
    const antes = new Terreno(base);
    for (const notas of [[note('Personal/Cinco/A.md'), ...base], base.filter((n) => n.path !== 'Personal/Cinco/N0.md')]) {
      const t = new Terreno(notas, antes.disposicion(), antes);
      for (const n of t.notas) if (antes.nota(n.path)) expect(n.pos.distanceTo(antes.nota(n.path)!.pos), n.path).toBeLessThan(0.3);
    }
  });

  it('editar una nota no obliga a rehacer el mundo; crear otra, sí', () => {
    expect(firmaDe(base.map((n) => ({ ...n, words: n.words + 9, mtime: 'x' })))).toBe(firmaDe(base));
    expect(firmaDe([...base, note('Tareas/Otra.md')])).not.toBe(firmaDe(base));
    const t = new Terreno(base);
    t.actualizarDatos(base.map((n) => (n.path === 'Tareas/N0.md' ? { ...n, words: 777, links: ['Memoria/N0.md'] } : n)));
    expect(t.nota('Tareas/N0.md')).toMatchObject({ palabras: 777 });
    expect(t.nota('Tareas/N0.md')!.enlaces.map((e) => e.path)).toEqual(['Memoria/N0.md']);
  });
});

describe('marcha', () => {
  const t = new Terreno(base);
  const nueva = () => new Marcha(t, t.notas[0]!, seeded(7));

  it('llega a todas las notas sin patinar, con cuatro patas o más apoyadas y sin estirarlas', () => {
    const m = nueva();
    let total = 0;
    let largas = 0;
    let patina = 0;
    let menos = 8;
    for (const n of t.notas) {
      m.ve(n);
      for (let i = 0; i < 40 * 40 && m.camina; i++) {
        const antes = m.patas.map((p) => ({ quieta: p.t >= 1, pie: p.pie.clone() }));
        m.actualizar(1 / 40);
        m.patas.forEach((p, k) => {
          total++;
          if (p.pie.distanceTo(p.cadera) > ALCANCE * 1.2) largas++;
          if (antes[k]!.quieta && p.t >= 1) patina = Math.max(patina, p.pie.distanceTo(antes[k]!.pie));
        });
        menos = Math.min(menos, m.patas.filter((p) => p.t >= 1).length);
      }
      expect(m.camina, n.path).toBe(false);
      expect(Math.hypot(m.pos.x - n.pos.x, m.pos.z - n.pos.z)).toBeLessThan(2.2);
    }
    expect(patina).toBe(0);
    expect(menos).toBeGreaterThanOrEqual(4);
    expect(largas / total).toBeLessThan(0.015);
  });

  it('al descansar se queda quieta donde terminó', () => {
    const m = nueva();
    m.ve(t.nota('Sistema/Tres/N1.md')!);
    pasos(m, 30);
    m.reposar = true;
    pasos(m, 4);
    const pos = m.pos.clone();
    const pies = m.patas.map((p) => p.pie.clone());
    pasos(m, 20);
    expect(Math.hypot(m.pos.x - pos.x, m.pos.z - pos.z)).toBe(0);
    m.patas.forEach((p, i) => expect(p.pie.distanceTo(pies[i]!)).toBe(0));
  });

  it('avisa al llegar una sola vez, también si cambia de destino a mitad de camino', () => {
    const m = nueva();
    const llegadas: string[] = [];
    m.alLlegar = (n) => llegadas.push(n.path);
    m.ve(t.nota('Sistema/Tres/N1.md')!);
    pasos(m, 0.6);
    m.ve(t.nota('Tareas/N0.md')!);
    pasos(m, 40);
    expect(llegadas).toEqual(['Tareas/N0.md']);
  });

  it('si se rehace el mundo mientras descansa, sigue descansando en su nota', () => {
    const m = nueva();
    m.colocar(t.nota('Personal/Cinco/N3.md')!);
    m.reposar = true;
    const otro = new Terreno([note('Personal/Cinco/A.md'), ...base], t.disposicion(), t);
    m.cambiarTerreno(otro, otro.nota('Personal/Cinco/N3.md')!);
    expect(m.camina).toBe(false);
    expect(m.reposar).toBe(true);
    // y si su nota ya no existe, va a otra y vuelve a descansar
    m.cambiarTerreno(otro, otro.nota('Tareas/N0.md')!);
    pasos(m, 40);
    expect(m.camina).toBe(false);
    expect(m.reposar).toBe(true);
  });

  it('colocar la libera aunque estuviera a medio camino', () => {
    const m = nueva();
    m.ve(t.nota('Sistema/Tres/N1.md')!);
    pasos(m, 0.5);
    expect(m.camina).toBe(true);
    m.colocar(t.nota('Tareas/N0.md')!);
    expect(m.camina).toBe(false);
  });

  it('colocar la deja en el destino al momento (movimiento reducido e historial)', () => {
    const m = nueva();
    const n = t.nota('Personal/Seis/N2.md')!;
    m.colocar(n);
    expect(m.camina).toBe(false);
    expect(Math.hypot(m.pos.x - n.pos.x, m.pos.z - n.pos.z)).toBeLessThan(2.2);
    expect(m.patas.every((p) => p.t >= 1 && p.pie.distanceTo(new Vector3(p.pie.x, t.suelo(p.pie.x, p.pie.z), p.pie.z)) < 0.05)).toBe(true);
  });
});
