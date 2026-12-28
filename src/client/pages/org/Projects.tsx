import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Clock, FolderKanban, Pause, Pencil, Play, Plus, Star, Timer } from 'lucide-react';
import { projectSchema, timeEntrySchema } from '@shared/schemas';
import { minutesByKey } from '@shared/logic/intervals';
import { projectProgress, sortTasks } from '@shared/logic/projects';
import { formatDuration } from '@shared/time';
import type { Project, Settings, Task, TimeEntry } from '@shared/types';
import { api } from '../../lib/api';
import { useInvalidate, useList, useResourceMutations } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { Badge, Button, Card, Check, DemoBadge, EmptyState, Field, FormError, Modal, PriorityBadge, ProgressBar, QueryState, SelectField, TextareaField } from '../../components/ui';
import { TaskDialog } from '../../components/TaskDialog';
import { useToast } from '../../components/Toast';
import { DurationDialog, useDurationAsk } from '../../components/DurationDialog';

const STATUS_LABEL: Record<Task['status'], string> = { pendiente: 'Pendiente', en_progreso: 'En progreso', completada: 'Completada', cancelada: 'Cancelada' };

export function ProjectsTab() {
  const prefs = usePrefs();
  const projects = useList('projects');
  // Aqui si hacen falta las tareas de los proyectos archivados (para verlos); el resto de la app no las recibe.
  const tasks = useList('tasks', { archivados: true });
  const time = useList('timeEntries', { limit: 5000 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [projectDialog, setProjectDialog] = useState<{ project: Project | null } | null>(null);
  const [taskDialog, setTaskDialog] = useState<{ task: Task | null } | null>(null);
  const [timeDialog, setTimeDialog] = useState<{ taskId: string | null } | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const invalidate = useInvalidate();
  const taskM = useResourceMutations('tasks');
  const duracion = useDurationAsk();
  const projectM = useResourceMutations('projects');

  const setActive = useMutation({
    mutationFn: (id: string) => api.put<Settings>('/settings', { ...prefs.settings, activeProjectId: id }),
    onSuccess: (s) => {
      qc.setQueryData(['settings'], s);
      toast.show('Proyecto activo actualizado', 'success');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const timer = useMutation({
    mutationFn: (args: { action: 'start'; taskId: string; projectId: string } | { action: 'stop' }) =>
      args.action === 'start' ? api.post('/time/timer/start', { category: 'trabajo', taskId: args.taskId, projectId: args.projectId }) : api.post('/time/timer/stop'),
    onSuccess: () => invalidate('timeEntries'),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });

  return (
    <QueryState queries={[projects, tasks, time]} lines={6}>
      {() => {
        const archivedCount = projects.data!.filter((p) => p.archived).length;
        // Los archivados quedan ocultos salvo que se pidan con «Ver archivados»; al archivar el proyecto abierto, la ficha pasa al primero sin archivar.
        const list = projects.data!.filter((p) => showArchived || !p.archived);
        const active = list.find((p) => p.id === (selectedId ?? prefs.settings.activeProjectId)) ?? list.find((p) => !p.archived) ?? null;
        const toggleArchive = (p: Project) =>
          projectM.update.mutate(
            { id: p.id, data: { archived: !p.archived } },
            {
              onSuccess: () => {
                invalidate('tasks');
                toast.show(p.archived ? `«${p.name}» desarchivado` : `«${p.name}» archivado`, 'success');
              },
            },
          );
        const now = Date.now();
        const perProject = minutesByKey(time.data!, (e) => e.projectId, null, now);
        const perTask = minutesByKey(time.data!, (e) => e.taskId, null, now);
        const running = time.data!.find((e) => e.end === null) ?? null;
        // Al completar: si hay tiempo medido (cronómetro o terminales) se dice; si no, se pregunta.
        const alCompletar = (t: { id: string; title: string }) => {
          if (running?.taskId === t.id) timer.mutate({ action: 'stop' });
          const min = perTask.get(t.id) ?? 0;
          if (min >= 1) toast.show(`«${t.title}»: has tardado ${formatDuration(min)}`, 'success');
          else duracion.preguntar(t);
        };
        const own = active ? sortTasks(tasks.data!.filter((t) => t.projectId === active.id)) : [];
        const progress = active ? projectProgress(own) : null;

        return (
          <div className="grid">
            <Card
              className="col-4"
              title="Proyectos"
              icon={<FolderKanban size={18} />}
              tone="violet"
              actions={
                <Button size="sm" onClick={() => setProjectDialog({ project: null })}>
                  <Plus size={14} aria-hidden /> Nuevo
                </Button>
              }
            >
              {list.length ? (
                <ul className="list">
                  {list.map((p) => {
                    const pr = projectProgress(tasks.data!.filter((t) => t.projectId === p.id));
                    const isActive = p.id === prefs.settings.activeProjectId;
                    return (
                      <li key={p.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                        <div className="row">
                          <span className="dot" style={{ background: p.color }} aria-hidden />
                          <button type="button" className="list-button" onClick={() => setSelectedId(p.id)} aria-current={active?.id === p.id ? 'true' : undefined}>
                            <span className="grow truncate list-title" style={{ color: active?.id === p.id ? 'var(--violet)' : undefined }}>
                              {p.name}
                            </span>
                          </button>
                          {isActive && !p.archived && <Badge tone="violet">Activo</Badge>}
                          {p.archived && <Badge>Archivado</Badge>}
                          <DemoBadge show={p.isDemo} />
                        </div>
                        <div className="row">
                          <div className="grow">
                            <ProgressBar value={pr} tone="violet" label={`Progreso de ${p.name}`} />
                          </div>
                          <span className="xsmall num muted" style={{ width: 44, textAlign: 'right' }}>
                            {prefs.pct(pr)}
                          </span>
                        </div>
                        <span className="xsmall faint">Tiempo dedicado: {formatDuration(perProject.get(p.id) ?? 0)}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <EmptyState title="Sin proyectos" action={<Button size="sm" onClick={() => setProjectDialog({ project: null })}>Crear proyecto</Button>} />
              )}
              {/* Debajo de la lista (en la cabecera se montaba sobre los títulos). */}
              {archivedCount > 0 && (
                <div className="projects-archived">
                  <Button size="sm" variant="ghost" aria-pressed={showArchived} onClick={() => setShowArchived((v) => !v)}>
                    <Archive size={14} aria-hidden /> {showArchived ? 'Ocultar archivados' : `Ver archivados (${archivedCount})`}
                  </Button>
                </div>
              )}
            </Card>

            {active ? (
              <Card
                className="col-8"
                title={active.name}
                subtitle={active.description ?? undefined}
                icon={<FolderKanban size={18} />}
                tone="violet"
                accent
                actions={
                  <>
                    <DemoBadge show={active.isDemo} />
                    <Button size="sm" variant="ghost" onClick={() => toggleArchive(active)} loading={projectM.update.isPending}>
                      {active.archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />} {active.archived ? 'Desarchivar' : 'Archivar'}
                    </Button>
                    {active.id !== prefs.settings.activeProjectId && !active.archived && (
                      <Button size="sm" onClick={() => setActive.mutate(active.id)}>
                        <Star size={14} aria-hidden /> Marcar como activo
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" icon aria-label="Editar proyecto" onClick={() => setProjectDialog({ project: active })}>
                      <Pencil size={14} />
                    </Button>
                  </>
                }
              >
                <div className="grid" style={{ alignItems: 'center' }}>
                  <div className="col-4 stat">
                    <span className="stat-label">Progreso ponderado</span>
                    <span className="hero-number">{prefs.pct(progress)}</span>
                  </div>
                  <div className="col-4 stat">
                    <span className="stat-label">Tareas completadas</span>
                    <span className="stat-value">
                      {own.filter((t) => t.status === 'completada').length} / {own.filter((t) => t.status !== 'cancelada').length}
                    </span>
                  </div>
                  <div className="col-4 stat">
                    <span className="stat-label">Tiempo dedicado</span>
                    <span className="stat-value">{formatDuration(perProject.get(active.id) ?? 0)}</span>
                  </div>
                </div>
                <ProgressBar value={progress} tone="violet" label={`Progreso de ${active.name}`} />

                {running && (
                  <div className="demo-banner" style={{ borderStyle: 'solid', borderColor: 'rgb(77 225 168 / .4)', background: 'var(--green-soft)' }}>
                    <Timer size={16} aria-hidden color="var(--green)" />
                    <p>
                      Cronómetro en marcha desde las {prefs.time(running.start)}
                      {running.taskId ? ` · ${tasks.data!.find((t) => t.id === running.taskId)?.title ?? ''}` : ''}
                    </p>
                    <Button size="sm" onClick={() => timer.mutate({ action: 'stop' })}>
                      <Pause size={14} aria-hidden /> Detener
                    </Button>
                  </div>
                )}

                <div className="spread">
                  <h3 className="small muted">Tareas por prioridad</h3>
                  <div className="row-wrap">
                    <Button size="sm" onClick={() => setTimeDialog({ taskId: null })}>
                      <Clock size={14} aria-hidden /> Registrar tiempo
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => setTaskDialog({ task: null })}>
                      <Plus size={14} aria-hidden /> Tarea
                    </Button>
                  </div>
                </div>
                {own.length ? (
                  <ul className="list">
                    {own.map((t) => {
                      const isRunning = running?.taskId === t.id;
                      return (
                        <li key={t.id} className="list-item tarea-proyecto">
                          <Check checked={t.status === 'completada'} label={`Completar ${t.title}`} onChange={(v) => {
                            taskM.update.mutate({ id: t.id, data: { status: v ? 'completada' : 'pendiente' } });
                            if (v) alCompletar(t);
                          }} />
                          <button type="button" className="list-button" onClick={() => setTaskDialog({ task: t })}>
                            <span className="grow" style={{ minWidth: 0 }}>
                              <span className={`truncate list-title small ${t.status === 'completada' ? 'done-text' : ''}`} style={{ display: 'block' }}>
                                {t.title}
                              </span>
                              <span className="xsmall faint">
                                Peso {t.weight} · {formatDuration(perTask.get(t.id) ?? 0)}
                                {t.dueDate ? ` · vence ${prefs.dateShort(t.dueDate)}` : ''}
                              </span>
                            </span>
                          </button>
                          <label className="sr-only" htmlFor={`st-${t.id}`}>
                            Estado de {t.title}
                          </label>
                          <select id={`st-${t.id}`} className="select task-status-select" value={t.status} onChange={(e) => {
                            taskM.update.mutate({ id: t.id, data: { status: e.target.value } });
                            if (e.target.value === 'completada' && t.status !== 'completada') alCompletar(t);
                          }}>
                            {Object.entries(STATUS_LABEL).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                          <span className="task-priority-slot">
                            <PriorityBadge priority={t.priority} />
                          </span>
                          <Button
                            size="sm"
                            variant={isRunning ? 'primary' : 'ghost'}
                            icon
                            aria-label={isRunning ? `Detener cronómetro de ${t.title}` : `Iniciar cronómetro en ${t.title}`}
                            onClick={() => timer.mutate(isRunning ? { action: 'stop' } : { action: 'start', taskId: t.id, projectId: active.id })}
                          >
                            {isRunning ? <Pause size={14} /> : <Play size={14} />}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <EmptyState title="El proyecto no tiene tareas">Añade tareas con su peso para calcular el progreso.</EmptyState>
                )}
              </Card>
            ) : (
              <Card className="col-8" title="Sin proyecto seleccionado">
                <EmptyState title="Crea un proyecto para empezar" />
              </Card>
            )}

            <TimeTable className="col-12" projects={list} tasks={tasks.data!} entries={time.data!} />

            <ProjectDialog open={projectDialog !== null} project={projectDialog?.project ?? null} onClose={() => setProjectDialog(null)} />
            <TaskDialog
              open={taskDialog !== null}
              task={taskDialog?.task ? (tasks.data!.find((x) => x.id === taskDialog.task!.id) ?? taskDialog.task) : null}
              defaultProjectId={active?.id ?? null}
              onClose={() => setTaskDialog(null)}
            />
            <TimeEntryDialog open={timeDialog !== null} projectId={active?.id ?? null} tasks={own} onClose={() => setTimeDialog(null)} />
            <DurationDialog tarea={duracion.tarea} onClose={duracion.cerrar} />
          </div>
        );
      }}
    </QueryState>
  );
}

function TimeTable({ className, projects, tasks, entries }: { className: string; projects: Project[]; tasks: Task[]; entries: TimeEntry[] }) {
  const prefs = usePrefs();
  const recent = entries.filter((e) => e.projectId || e.taskId).slice(0, 12);
  return (
    <Card className={className} title="Registros de tiempo de trabajo" subtitle="Los intervalos solapados se cuentan una sola vez en los totales" icon={<Clock size={18} />}>
      {recent.length ? (
        <div className="table-wrap tarjetas">
          <table className="table">
            <thead>
              <tr>
                <th>Día</th>
                <th>Intervalo</th>
                <th>Proyecto</th>
                <th>Tarea</th>
                <th className="num">Duración</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((e) => (
                <tr key={e.id}>
                  <td data-label="Día">{prefs.dateShort(prefs.dateOf(e.start))}</td>
                  <td className="num" data-label="Intervalo">
                    {prefs.time(e.start)} – {e.end ? prefs.time(e.end) : 'en curso'}
                  </td>
                  <td data-label="Proyecto">{projects.find((p) => p.id === e.projectId)?.name ?? '—'}</td>
                  <td data-label="Tarea">
                    {tasks.find((t) => t.id === e.taskId)?.title ?? '—'} <DemoBadge show={e.isDemo} />
                  </td>
                  <td className="num" data-label="Duración">{formatDuration(((e.end ? Date.parse(e.end) : Date.now()) - Date.parse(e.start)) / 60_000)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="Sin registros de tiempo">Usa el cronómetro de una tarea o registra un intervalo.</EmptyState>
      )}
    </Card>
  );
}

function ProjectDialog({ open, project, onClose }: { open: boolean; project: Project | null; onClose: () => void }) {
  const { create, update, remove } = useResourceMutations('projects');
  const [f, setF] = useState({ name: '', description: '', color: '#A18BFF', archived: false });
  const [error, setError] = useState<string | null>(null);
  const [init, setInit] = useState<string | null | undefined>(undefined);
  const key = open ? (project?.id ?? null) : undefined;
  if (key !== init) {
    setInit(key);
    setError(null);
    setF(project ? { name: project.name, description: project.description ?? '', color: project.color, archived: project.archived } : { name: '', description: '', color: '#A18BFF', archived: false });
  }
  const save = async () => {
    const payload = { name: f.name, description: f.description || null, color: f.color.toUpperCase(), archived: f.archived };
    const r = projectSchema.safeParse(payload);
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'Datos no válidos');
    try {
      if (project) await update.mutateAsync({ id: project.id, data: payload });
      else await create.mutateAsync(payload);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={project ? 'Editar proyecto' : 'Nuevo proyecto'}
      footer={
        <>
          {project && (
            <Button
              variant="danger"
              style={{ marginRight: 'auto' }}
              onClick={async () => {
                if (!window.confirm('¿Eliminar el proyecto? Sus tareas quedarán sin proyecto.')) return;
                await remove.mutateAsync(project.id);
                onClose();
              }}
            >
              Eliminar
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={error} />
      <Field label="Nombre" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
      <TextareaField label="Descripción" value={f.description} rows={3} onChange={(e) => setF({ ...f, description: e.target.value })} />
      <Field label="Color" type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} style={{ padding: 4, width: 80 }} />
      <label className="checkbox">
        <input type="checkbox" checked={f.archived} onChange={(e) => setF({ ...f, archived: e.target.checked })} /> Archivado
      </label>
    </Modal>
  );
}

function TimeEntryDialog({ open, projectId, tasks, onClose }: { open: boolean; projectId: string | null; tasks: Task[]; onClose: () => void }) {
  const prefs = usePrefs();
  const { create } = useResourceMutations('timeEntries');
  const [f, setF] = useState({ date: prefs.today(), start: '09:00', end: '10:00', taskId: '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const payload = {
      start: prefs.toIso(f.date, f.start),
      end: prefs.toIso(f.date, f.end),
      category: 'trabajo',
      projectId,
      taskId: f.taskId || null,
      device: null,
      app: null,
      origin: 'manual',
      note: null,
    };
    const r = timeEntrySchema.safeParse(payload);
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'Datos no válidos');
    try {
      await create.mutateAsync(payload);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Registrar tiempo de trabajo"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={error} />
      <div className="form-grid">
        <Field label="Día" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <SelectField label="Tarea" value={f.taskId} onChange={(e) => setF({ ...f, taskId: e.target.value })}>
          <option value="">Solo proyecto</option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </SelectField>
        <Field label="Inicio" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
        <Field label="Fin" type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
      </div>
      <p className="xsmall faint">Si el intervalo se solapa con otro ya registrado, los totales lo cuentan una sola vez.</p>
    </Modal>
  );
}
