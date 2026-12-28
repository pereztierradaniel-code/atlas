// Tareas del dashboard para vincularlas a una terminal (fase 7, paso 7). Comparten base con el dashboard:
// se leen de /api/tasks y «Marcar hecha» es el mismo PATCH que usa Atlas. La tarea nunca se marca sola.

import { useCallback, useEffect, useState } from 'react';
import type { Project, Task } from '@shared/types';
import { PREFIJO_CURSO } from '@shared/logic/organizer';
import { pedir } from './useTerminales';

export type TareaBreve = Pick<Task, 'id' | 'title' | 'status' | 'dueDate'> & { curso?: boolean };

const abierta = (t: TareaBreve) => t.status === 'pendiente' || t.status === 'en_progreso';

/** Tareas que se pueden elegir: las abiertas (las que vencen antes primero), sin las de cursos, y, si hay, la ya vinculada. */
export function tareasParaElegir(tareas: readonly TareaBreve[], vinculada: string | null = null): TareaBreve[] {
  return tareas
    .filter((t) => (abierta(t) && !t.curso) || t.id === vinculada)
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.title.localeCompare(b.title, 'es'));
}

export const accionesTarea = {
  hecha: (taskId: string) => pedir('PATCH', `/api/tasks/${encodeURIComponent(taskId)}`, { status: 'completada' }),
};

export interface UsoTareas {
  tareas: TareaBreve[];
  titulo: (id: string | null) => string | null;
  recargar: () => void;
}

export function useTareas(): UsoTareas {
  const [tareas, setTareas] = useState<TareaBreve[]>([]);
  const recargar = useCallback(() => {
    Promise.all([pedir<Task[]>('GET', '/api/tasks?limit=2000'), pedir<Project[]>('GET', '/api/projects?limit=2000')])
      .then(([ts, ps]) => {
        const cursos = new Set(ps.filter((p) => p.name.startsWith(PREFIJO_CURSO)).map((p) => p.id));
        setTareas(ts.map(({ id, title, status, dueDate, projectId }) => ({ id, title, status, dueDate, curso: projectId !== null && cursos.has(projectId) })));
      })
      .catch(() => undefined /* sin tareas: el selector sale vacío */);
  }, []);
  useEffect(() => {
    recargar();
    // Al volver a la ventana se releen (Dani puede haber creado o cerrado tareas en el dashboard).
    window.addEventListener('focus', recargar);
    return () => window.removeEventListener('focus', recargar);
  }, [recargar]);
  const titulo = useCallback((id: string | null) => (id ? (tareas.find((t) => t.id === id)?.title ?? null) : null), [tareas]);
  return { tareas, titulo, recargar };
}
