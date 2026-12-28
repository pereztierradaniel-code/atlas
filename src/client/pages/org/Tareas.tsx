// Pestaña «Tareas»: las de hoy y las próximas importantes (antes estas últimas vivían en Inicio).

import { useMemo, useState } from 'react';
import { ListTodo } from 'lucide-react';
import { sortTasks } from '@shared/logic/projects';
import type { Task } from '@shared/types';
import { useList, useResourceMutations } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { Badge, Card, Check, DemoBadge, EmptyState, PriorityBadge, QueryState } from '../../components/ui';
import { TaskDialog } from '../../components/TaskDialog';
import { TodayTasks } from '../../components/widgets/homeCards';

export function TareasTab() {
  const today = usePrefs().today();
  return (
    <div className="grid">
      <TodayTasks className="col-12" date={today} />
      <ProximasTareas className="col-12" />
    </div>
  );
}

function ProximasTareas({ className }: { className: string }) {
  const prefs = usePrefs();
  const allTasks = useList('tasks');
  const taskM = useResourceMutations('tasks');
  const [dialog, setDialog] = useState<{ task: Task } | null>(null);
  // Primero las que están en progreso (cualquier prioridad); después las pendientes de prioridad alta
  // de hoy en adelante o sin fecha (las atrasadas no salen).
  const upcoming = useMemo(() => {
    const today = prefs.today();
    const vivas = (allTasks.data ?? []).filter((t) => t.status === 'en_progreso' || (t.status === 'pendiente' && t.priority === 'alta' && (!t.dueDate || t.dueDate >= today)));
    return sortTasks(vivas).slice(0, 5);
  }, [allTasks.data, prefs]);

  return (
    <Card className={className} title="Próximas tareas importantes" subtitle="Primero las que están en progreso; después, las de prioridad alta" icon={<ListTodo size={18} />} tone="violet">
      <QueryState queries={[allTasks]}>
        {() =>
          upcoming.length ? (
            <ul className="list">
              {upcoming.map((t) => (
                <li key={t.id} className="list-item task-row" data-priority={t.priority}>
                  <Check checked={false} label={`Completar ${t.title}`} onChange={() => taskM.update.mutate({ id: t.id, data: { status: 'completada' } })} />
                  <button type="button" className="list-button" onClick={() => setDialog({ task: t })}>
                    <span className="grow truncate list-title" title={t.title}>{t.title}</span>
                  </button>
                  <span className="xsmall muted num">{t.dueDate ? `${prefs.dateShort(t.dueDate)} ${t.dueTime ?? ''}` : 'Sin fecha'}</span>
                  <Badge>{t.status === 'en_progreso' ? 'En progreso' : 'Pendiente'}</Badge>
                  <PriorityBadge priority={t.priority} />
                  <DemoBadge show={t.isDemo} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Sin tareas de prioridad alta" />
          )
        }
      </QueryState>
      <TaskDialog open={dialog !== null} task={dialog ? (allTasks.data?.find((x) => x.id === dialog.task.id) ?? dialog.task) : null} defaultDate={prefs.today()} onClose={() => setDialog(null)} />
    </Card>
  );
}
