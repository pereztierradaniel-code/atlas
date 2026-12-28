import { describe, expect, it } from 'vitest';
import { groupNotes } from '../src/shared/logic/notes';
import type { Note } from '../src/shared/types';

const base = { isDemo: false, createdAt: '2026-01-01T00:00:00Z' };
const nota = (id: string, projectId: string | null, updatedAt: string): Note => ({ ...base, id, title: id, body: '', projectId, updatedAt });
const proj = (id: string, name: string, archived = false) => ({ id, name, archived, color: '#fff' });

describe('groupNotes', () => {
  it('pone las sueltas primero y luego los proyectos por nombre, recientes arriba', () => {
    const g = groupNotes(
      [nota('a', 'p2', '2026-02-01T00:00:00Z'), nota('b', null, '2026-01-01T00:00:00Z'), nota('c', 'p1', '2026-03-01T00:00:00Z'), nota('d', 'p2', '2026-04-01T00:00:00Z'), nota('e', null, '2026-05-01T00:00:00Z')],
      [proj('p2', 'Web'), proj('p1', 'Álbum')],
    );
    expect(g.map((x) => x.project?.name ?? 'sueltas')).toEqual(['sueltas', 'Álbum', 'Web']);
    expect(g[0]!.notes.map((n) => n.id)).toEqual(['e', 'b']);
    expect(g[2]!.notes.map((n) => n.id)).toEqual(['d', 'a']);
  });
  it('omite proyectos sin notas y deja los archivados al final', () => {
    const g = groupNotes([nota('a', 'p1', '2026-01-01T00:00:00Z'), nota('b', 'p2', '2026-01-01T00:00:00Z')], [proj('p1', 'Antiguo', true), proj('p2', 'Zeta'), proj('p3', 'Vacío')]);
    expect(g.map((x) => x.project?.name)).toEqual(['Zeta', 'Antiguo']);
  });
  it('una nota de un proyecto que ya no existe cuenta como suelta', () => {
    const g = groupNotes([nota('a', 'borrado', '2026-01-01T00:00:00Z')], []);
    expect(g).toHaveLength(1);
    expect(g[0]!.project).toBeNull();
  });
  it('sin notas no hay grupos', () => {
    expect(groupNotes([], [proj('p1', 'X')])).toEqual([]);
  });
});
