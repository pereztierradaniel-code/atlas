import { describe, expect, it } from 'vitest';
import type { GraphNote } from '../src/client/pages/brain/graph';
import type { SpiderEvent } from '../src/client/pages/brain/useSpiderActivity';
import { HEAVY_BYTES, brainHealth } from '../src/client/pages/brain/health';

// Salud del cerebro: notas pesadas, huérfanas, enlaces rotos, notas antiguas que consulta Claude,
// la más consultada y la cobertura por estructura (total y hoy).

const NOW = Date.parse('2026-11-07T12:00:00.000Z');
const note = (path: string, o: Partial<GraphNote> = {}): GraphNote => ({
  path,
  title: path.replace(/^.*\//, '').replace(/\.md$/, ''),
  folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  mtime: '2026-11-06T00:00:00.000Z',
  words: 300,
  heads: [],
  links: [],
  size: 2000,
  broken: [],
  ...o,
});
const ev = (path: string, ts = '2026-11-07T10:00:00.000Z', kind: SpiderEvent['kind'] = 'read'): SpiderEvent => ({ ts, kind, path });

const notes = [
  note('Memoria/Indice.md', { links: ['Memoria/Decisiones.md', 'Tareas/EnCurso.md'] }),
  note('Memoria/Decisiones.md', { size: HEAVY_BYTES + 1, broken: ['NoExiste', 'Otra'] }),
  note('Memoria/Vieja.md', { mtime: '2026-09-01T00:00:00.000Z' }),
  note('Tareas/EnCurso.md', { links: ['Memoria/Indice.md'] }),
  note('Tareas/Suelta.md'),
  note('Tareas/Hecha.md', { links: ['Tareas/EnCurso.md'] }),
];
const events = [ev('Memoria/Indice.md'), ev('Memoria/Indice.md'), ev('Memoria/Vieja.md'), ev('Memoria/Indice.md', '2026-11-05T10:00:00.000Z'), ev('Memoria', undefined, 'search')];

describe('salud del cerebro', () => {
  const h = brainHealth(notes, events, NOW);

  it('cuenta las notas pesadas (más de 15 KB)', () => {
    expect(h.heavy.map((n) => n.path)).toEqual(['Memoria/Decisiones.md']);
    expect(h.biggest[0]!.path).toBe('Memoria/Decisiones.md');
  });

  it('las huérfanas no tienen enlaces de entrada ni de salida', () => {
    expect(h.orphans.map((n) => n.path).sort()).toEqual(['Memoria/Vieja.md', 'Tareas/Suelta.md']);
  });

  it('suma los enlaces rotos y lista sus notas', () => {
    expect(h.brokenLinks).toBe(2);
    expect(h.withBroken.map((n) => n.path)).toEqual(['Memoria/Decisiones.md']);
  });

  it('notas antiguas leídas: llevan más de 30 días sin cambios', () => {
    expect(h.oldRead.map((n) => n.path)).toEqual(['Memoria/Vieja.md']);
  });

  it('la más consultada cuenta solo lecturas', () => {
    expect(h.mostRead).toEqual({ path: 'Memoria/Indice.md', count: 3 });
  });

  it('reparte las notas en sanas y con problemas sin contarlas dos veces', () => {
    expect(h.status.healthy + h.status.orphan + h.status.heavy + h.status.broken).toBe(notes.length);
    expect(h.status.healthy).toBe(3);
  });

  it('cobertura por estructura: leído en total y hoy', () => {
    const mem = h.coverage.find((c) => c.key === 'Memoria')!;
    expect(mem.total).toBe(3);
    expect(mem.read).toBe(2);
    expect(mem.today).toBe(2);
    expect(h.coverage.find((c) => c.key === 'Tareas')!.read).toBe(0);
  });

  it('funciona con datos antiguos sin tamaño ni enlaces rotos', () => {
    const old = notes.map(({ size: _s, broken: _b, ...rest }) => rest as GraphNote);
    const r = brainHealth(old, [], NOW);
    expect(r.heavy).toEqual([]);
    expect(r.brokenLinks).toBe(0);
  });
});
