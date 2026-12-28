import { useEffect, useState } from 'react';
import { taskSchema } from '@shared/schemas';
import type { Task } from '@shared/types';
import { ApiError } from '../lib/api';
import { useList, useResourceMutations } from '../lib/data';
import { usePrefs } from '../lib/prefs';
import { Button, DemoBadge, Field, FormError, Modal, SelectField, TextareaField } from './ui';
import { useToast } from './Toast';

interface Draft {
  title: string;
  notes: string;
  dueDate: string;
  dueTime: string;
  priority: Task['priority'];
  status: Task['status'];
  projectId: string;
  weight: string;
}

const empty = (date: string | null, projectId: string | null): Draft => ({
  title: '',
  notes: '',
  dueDate: date ?? '',
  dueTime: '',
  priority: 'media',
  status: 'pendiente',
  projectId: projectId ?? '',
  weight: '1',
});

/** Crear, ver y editar una tarea. `task` null = nueva. */
export function TaskDialog({
  open,
  onClose,
  task,
  defaultDate = null,
  defaultProjectId = null,
}: {
  open: boolean;
  onClose: () => void;
  task: Task | null;
  defaultDate?: string | null;
  defaultProjectId?: string | null;
}) {
  const { create, update, remove } = useResourceMutations('tasks');
  const projects = useList('projects');
  const toast = useToast();
  const prefs = usePrefs();
  const [d, setD] = useState<Draft>(empty(defaultDate, defaultProjectId));
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setD(
      task
        ? {
            title: task.title,
            notes: task.notes ?? '',
            dueDate: task.dueDate ?? '',
            dueTime: task.dueTime ?? '',
            priority: task.priority,
            status: task.status,
            projectId: task.projectId ?? '',
            weight: String(task.weight),
          }
        : empty(defaultDate, defaultProjectId),
    );
  }, [open, task, defaultDate, defaultProjectId]);

  const submit = async () => {
    const payload = {
      title: d.title,
      notes: d.notes || null,
      dueDate: d.dueDate || null,
      dueTime: d.dueTime || null,
      priority: d.priority,
      status: d.status,
      projectId: d.projectId || null,
      weight: Number(d.weight),
    };
    const r = taskSchema.safeParse(payload);
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    try {
      if (task) await update.mutateAsync({ id: task.id, data: payload });
      else await create.mutateAsync(payload);
      toast.show(task ? 'Tarea actualizada' : 'Tarea creada', 'success');
      onClose();
    } catch (e) {
      setErrors(e instanceof ApiError ? { ...e.fields, _: e.message } : { _: (e as Error).message });
    }
  };

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="row">
          {task ? 'Detalle de la tarea' : 'Nueva tarea'} <DemoBadge show={task?.isDemo} />
        </span>
      }
      footer={
        <>
          {task && (
            <Button
              variant="danger"
              onClick={async () => {
                if (!window.confirm('¿Eliminar esta tarea?')) return;
                await remove.mutateAsync(task.id);
                onClose();
              }}
              style={{ marginRight: 'auto' }}
            >
              Eliminar
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={submit} loading={create.isPending || update.isPending}>
            Guardar
          </Button>
        </>
      }
    >
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="full">
          <FormError message={errors._} />
        </div>
        <Field className="full" label="Título" value={d.title} onChange={(e) => set('title', e.target.value)} error={errors.title} autoFocus />
        <Field label="Fecha límite" type="date" value={d.dueDate} onChange={(e) => set('dueDate', e.target.value)} error={errors.dueDate} />
        <Field label="Hora (opcional)" type="time" value={d.dueTime} onChange={(e) => set('dueTime', e.target.value)} error={errors.dueTime} />
        <SelectField label="Prioridad" value={d.priority} onChange={(e) => set('priority', e.target.value as Task['priority'])}>
          <option value="alta">Alta</option>
          <option value="media">Media</option>
          <option value="baja">Baja</option>
        </SelectField>
        <SelectField label="Estado" value={d.status} onChange={(e) => set('status', e.target.value as Task['status'])}>
          <option value="pendiente">Pendiente</option>
          <option value="en_progreso">En progreso</option>
          <option value="completada">Completada</option>
          <option value="cancelada">Cancelada</option>
        </SelectField>
        <SelectField label="Proyecto" value={d.projectId} onChange={(e) => set('projectId', e.target.value)}>
          <option value="">Sin proyecto</option>
          {projects.data?.filter((p) => !p.archived || p.id === d.projectId).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.isDemo ? ' (demo)' : ''}
            </option>
          ))}
        </SelectField>
        <Field
          label="Peso en el progreso"
          type="number"
          min={0.1}
          step={0.5}
          value={d.weight}
          onChange={(e) => set('weight', e.target.value)}
          error={errors.weight}
          hint="Cuánto aporta al % del proyecto"
        />
        <TextareaField className="full" label="Notas" value={d.notes} onChange={(e) => set('notes', e.target.value)} rows={3} />
        {task?.completedAt && <p className="full xsmall faint">Completada el {prefs.dateShort(prefs.dateOf(task.completedAt))} a las {prefs.time(task.completedAt)}</p>}
      </form>
    </Modal>
  );
}
