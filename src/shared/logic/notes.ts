// Bloc de notas: agrupa las notas por proyecto (las sueltas primero).

import type { Note, Project } from '../types';

export interface NoteGroup {
  /** null = notas sueltas. */
  project: Pick<Project, 'id' | 'name' | 'archived' | 'color'> | null;
  notes: Note[];
}

/**
 * Sueltas primero; despues los proyectos por nombre. Solo salen proyectos con notas
 * (los archivados al final, para no estorbar) y las notas van de la mas reciente a la mas antigua.
 */
export function groupNotes(notes: Note[], projects: Pick<Project, 'id' | 'name' | 'archived' | 'color'>[]): NoteGroup[] {
  const byRecent = (a: Note, b: Note) => b.updatedAt.localeCompare(a.updatedAt);
  const loose = notes.filter((n) => !n.projectId || !projects.some((p) => p.id === n.projectId)).sort(byRecent);
  const groups: NoteGroup[] = loose.length ? [{ project: null, notes: loose }] : [];
  const withNotes = projects
    .map((p) => ({ project: p, notes: notes.filter((n) => n.projectId === p.id).sort(byRecent) }))
    .filter((g) => g.notes.length > 0)
    .sort((a, b) => Number(a.project.archived) - Number(b.project.archived) || a.project.name.localeCompare(b.project.name, 'es'));
  return [...groups, ...withNotes];
}
