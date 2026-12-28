import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { eventSchema } from '@shared/schemas';
import { addDays, daysInMonth, isoWeekday, startOfMonth, type DateStr } from '@shared/time';
import type { CalendarEvent, Task } from '@shared/types';
import { ApiError } from '../../lib/api';
import { useLastSync, useList, useResourceMutations } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { Badge, Button, Card, Check, DemoBadge, EmptyState, Field, FormError, Modal, PriorityBadge, QueryState, SourceBadge, TextareaField } from '../../components/ui';
import { TaskDialog } from '../../components/TaskDialog';

const DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export function CalendarTab() {
  const prefs = usePrefs();
  const [selected, setSelected] = useState<DateStr>(prefs.today());
  const [month, setMonth] = useState<DateStr>(startOfMonth(prefs.today()));
  const gridStart = addDays(month, 1 - isoWeekday(month));
  const gridEnd = addDays(gridStart, 41);
  const events = useList('events', { from: prefs.toIso(gridStart, '00:00'), to: prefs.toIso(addDays(gridEnd, 1), '00:00') });
  const tasks = useList('tasks', { from: gridStart, to: addDays(prefs.today(), 60) > gridEnd ? addDays(prefs.today(), 60) : gridEnd });
  const taskM = useResourceMutations('tasks');
  const calSync = useLastSync('google-calendar');
  const [eventDialog, setEventDialog] = useState<{ event: CalendarEvent | null } | null>(null);
  const [taskDialog, setTaskDialog] = useState<{ task: Task | null } | null>(null);

  const byDay = useMemo(() => {
    const m = new Map<DateStr, { events: CalendarEvent[]; tasks: Task[] }>();
    const get = (d: DateStr) => m.get(d) ?? (m.set(d, { events: [], tasks: [] }), m.get(d)!);
    for (const e of events.data ?? []) {
      // Un evento de varios dias aparece en cada dia que abarca.
      const s = prefs.dateOf(e.start);
      const en = prefs.dateOf(new Date(Math.max(Date.parse(e.start), Date.parse(e.end) - 1)).toISOString());
      for (let d = s; d <= en; d = addDays(d, 1)) get(d).events.push(e);
    }
    for (const t of tasks.data ?? []) if (t.dueDate && t.status !== 'cancelada') get(t.dueDate).tasks.push(t);
    return m;
  }, [events.data, tasks.data, prefs]);

  const day = byDay.get(selected) ?? { events: [], tasks: [] };
  const timeline = [
    ...day.events.map((e) => ({ kind: 'event' as const, sort: e.allDay ? '00:00' : prefs.time(e.start), item: e })),
    ...day.tasks.map((t) => ({ kind: 'task' as const, sort: t.dueTime ?? '99:99', item: t })),
  ].sort((a, b) => a.sort.localeCompare(b.sort));

  return (
    <div className="grid">
      <Card
        className="col-5"
        title="Vista del día"
        subtitle={<span className="cap">{prefs.dateLong(selected)}</span>}
        icon={<CalendarClock size={18} />}
        accent
        actions={
          <>
            <Button size="sm" onClick={() => setEventDialog({ event: null })}>
              <Plus size={14} aria-hidden /> Evento
            </Button>
            <Button size="sm" onClick={() => setTaskDialog({ task: null })}>
              <Plus size={14} aria-hidden /> Tarea
            </Button>
          </>
        }
      >
        <QueryState queries={[events, tasks]}>
          {() =>
            timeline.length ? (
              <div className="timeline">
                {timeline.map((row) =>
                  row.kind === 'event' ? (
                    <div key={row.item.id} className="timeline-item">
                      <span className="timeline-time">{row.item.allDay ? 'Todo el día' : `${prefs.time(row.item.start)}\n${prefs.time(row.item.end)}`}</span>
                      <button type="button" className="timeline-body list-button" data-kind="event" onClick={() => setEventDialog({ event: row.item })} style={{ display: 'block' }}>
                        <span className="row-wrap">
                          <Badge tone="blue">Evento</Badge>
                          <SourceBadge source={row.item.source} />
                          <span className="list-title small">{row.item.title}</span>
                          <DemoBadge show={row.item.isDemo} />
                        </span>
                        {row.item.location && <span className="xsmall faint">{row.item.location}</span>}
                      </button>
                    </div>
                  ) : (
                    <div key={row.item.id} className="timeline-item">
                      <span className="timeline-time">{row.item.dueTime ?? 'Sin hora'}</span>
                      <div className="timeline-body row task-row" data-kind="task" data-priority={row.item.priority}>
                        <Check checked={row.item.status === 'completada'} label={`Completar ${row.item.title}`} onChange={(v) => taskM.update.mutate({ id: row.item.id, data: { status: v ? 'completada' : 'pendiente' } })} />
                        <button type="button" className="list-button" onClick={() => setTaskDialog({ task: row.item })}>
                          <span className="row" style={{ minWidth: 0, flexWrap: 'nowrap' }}>
                            <Badge tone="violet">Tarea</Badge>
                            <span className={`grow truncate list-title small ${row.item.status === 'completada' ? 'done-text' : ''}`} title={row.item.title}>{row.item.title}</span>
                            <PriorityBadge priority={row.item.priority} />
                            <DemoBadge show={row.item.isDemo} />
                          </span>
                        </button>
                      </div>
                    </div>
                  ),
                )}
              </div>
            ) : (
              <EmptyState title="Día libre">No hay eventos ni tareas con fecha límite este día.</EmptyState>
            )
          }
        </QueryState>
      </Card>

      <Card
        className="col-7"
        title="Calendario"
        subtitle={calSync.lastSync ? `Interno + Google Calendar (sincronizado ${prefs.relative(calSync.lastSync)})` : 'Calendario interno · Google Calendar sin sincronizar'}
        icon={<CalendarDays size={18} />}
        actions={
          <>
            <Button size="sm" variant="ghost" icon aria-label="Mes anterior" onClick={() => setMonth(startOfMonth(addDays(month, -1)))}>
              <ChevronLeft size={16} />
            </Button>
            <span className="small cap" style={{ minWidth: 120, textAlign: 'center', fontWeight: 600 }} aria-live="polite">
              {new Intl.DateTimeFormat(prefs.settings.locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}T12:00:00Z`))}
            </span>
            <Button size="sm" variant="ghost" icon aria-label="Mes siguiente" onClick={() => setMonth(addDays(month, daysInMonth(month)))}>
              <ChevronRight size={16} />
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setMonth(startOfMonth(prefs.today()));
                setSelected(prefs.today());
              }}
            >
              Hoy
            </Button>
          </>
        }
      >
        <div className="cal-grid" role="grid" aria-label="Calendario mensual">
          {DOW.map((d) => (
            <div key={d} className="cal-dow" role="columnheader">
              {d}
            </div>
          ))}
          {Array.from({ length: 42 }, (_, i) => {
            const d = addDays(gridStart, i);
            const info = byDay.get(d);
            const count = (info?.events.length ?? 0) + (info?.tasks.length ?? 0);
            return (
              <button
                key={d}
                type="button"
                role="gridcell"
                className="cal-cell"
                data-outside={d.slice(0, 7) !== month.slice(0, 7)}
                data-today={d === prefs.today()}
                data-selected={d === selected}
                data-has={count > 0}
                aria-selected={d === selected}
                aria-label={`${prefs.dateLong(d)}${count ? `, ${info!.events.length} eventos y ${info!.tasks.length} tareas` : ''}`}
                onClick={() => setSelected(d)}
              >
                <span className="cal-daynum">{Number(d.slice(8))}</span>
                {info?.events.slice(0, 2).map((e) => (
                  <span key={e.id} className="cal-chip" data-kind="event">
                    {e.allDay ? '' : `${prefs.time(e.start)} `}
                    {e.title}
                  </span>
                ))}
                {info?.tasks.slice(0, 2).map((t) => (
                  <span key={t.id} className="cal-chip" data-kind="task">
                    ☐ {t.title}
                  </span>
                ))}
                {count > 4 && <span className="xsmall faint">+{count - 4}</span>}
              </button>
            );
          })}
        </div>
        <div className="legend">
          <span className="legend-item">
            <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--blue-soft)', outline: '1px solid var(--blue)' }} /> Eventos
          </span>
          <span className="legend-item">
            <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--violet-soft)', outline: '1px solid var(--violet)' }} /> Tareas con fecha límite
          </span>
        </div>
      </Card>

      <EventDialog open={eventDialog !== null} event={eventDialog?.event ?? null} defaultDate={selected} onClose={() => setEventDialog(null)} />
      <TaskDialog open={taskDialog !== null} task={taskDialog?.task ? (tasks.data?.find((x) => x.id === taskDialog.task!.id) ?? taskDialog.task) : null} defaultDate={selected} onClose={() => setTaskDialog(null)} />
    </div>
  );
}

function EventDialog(props: { open: boolean; event: CalendarEvent | null; defaultDate: DateStr; onClose: () => void }) {
  if (props.event && props.event.source !== 'internal') return <SyncedEventDialog event={props.event} open={props.open} onClose={props.onClose} />;
  return <EditableEventDialog {...props} />;
}

/** Los eventos de Google Calendar se consultan aqui y se editan en Google. */
function SyncedEventDialog({ open, event, onClose }: { open: boolean; event: CalendarEvent; onClose: () => void }) {
  const prefs = usePrefs();
  const day = prefs.dateOf(event.start);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="row-wrap">
          {event.title} <SourceBadge source={event.source} />
        </span>
      }
      footer={
        <>
          {event.url && (
            <a className="btn" data-variant="primary" href={event.url} target="_blank" rel="noopener noreferrer">
              Abrir en Google Calendar
            </a>
          )}
          <Button onClick={onClose}>Cerrar</Button>
        </>
      }
    >
      <p className="small">
        <span className="cap">{prefs.dateLong(day)}</span>
        {event.allDay ? ' · Todo el día' : ` · ${prefs.time(event.start)} – ${prefs.time(event.end)}`}
      </p>
      {event.location && <p className="small muted">{event.location}</p>}
      {event.description && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{event.description}</p>}
      <p className="xsmall faint">Este evento viene de Google Calendar. Para cambiarlo, edítalo allí y vuelve a sincronizar.</p>
    </Modal>
  );
}

function EditableEventDialog({ open, event, defaultDate, onClose }: { open: boolean; event: CalendarEvent | null; defaultDate: DateStr; onClose: () => void }) {
  const prefs = usePrefs();
  const { create, update, remove } = useResourceMutations('events');
  const [f, setF] = useState({ title: '', date: defaultDate, start: '10:00', endDate: defaultDate, end: '11:00', allDay: false, location: '', description: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setErrors({});
    if (event) {
      setF({
        title: event.title,
        date: prefs.dateOf(event.start),
        start: prefs.time(event.start),
        endDate: prefs.dateOf(event.end),
        end: prefs.time(event.end),
        allDay: event.allDay,
        location: event.location ?? '',
        description: event.description ?? '',
      });
    } else setF({ title: '', date: defaultDate, start: '10:00', endDate: defaultDate, end: '11:00', allDay: false, location: '', description: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event, defaultDate]);

  const save = async () => {
    const payload = {
      title: f.title,
      description: f.description || null,
      location: f.location || null,
      start: prefs.toIso(f.date, f.allDay ? '00:00' : f.start),
      end: f.allDay ? prefs.toIso(addDays(f.endDate, 1), '00:00') : prefs.toIso(f.endDate, f.end),
      allDay: f.allDay,
    };
    const r = eventSchema.safeParse(payload);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    try {
      if (event) await update.mutateAsync({ id: event.id, data: payload });
      else await create.mutateAsync(payload);
      onClose();
    } catch (e) {
      setErrors(e instanceof ApiError ? { ...e.fields, _: e.message } : { _: (e as Error).message });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="row">
          {event ? 'Editar evento' : 'Nuevo evento'} <DemoBadge show={event?.isDemo} />
        </span>
      }
      footer={
        <>
          {event && (
            <Button
              variant="danger"
              style={{ marginRight: 'auto' }}
              onClick={async () => {
                if (!window.confirm('¿Eliminar el evento?')) return;
                await remove.mutateAsync(event.id);
                onClose();
              }}
            >
              Eliminar
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save} loading={create.isPending || update.isPending}>
            Guardar
          </Button>
        </>
      }
    >
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="full">
          <FormError message={errors._} />
        </div>
        <Field className="full" label="Título" value={f.title} error={errors.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />
        <label className="checkbox full">
          <input type="checkbox" checked={f.allDay} onChange={(e) => setF({ ...f, allDay: e.target.checked })} /> Todo el día
        </label>
        <Field label="Fecha de inicio" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value, endDate: f.endDate < e.target.value ? e.target.value : f.endDate })} />
        {!f.allDay && <Field label="Hora de inicio" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />}
        <Field label="Fecha de fin" type="date" value={f.endDate} min={f.date} error={errors.end} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
        {!f.allDay && <Field label="Hora de fin" type="time" value={f.end} error={errors.end} onChange={(e) => setF({ ...f, end: e.target.value })} />}
        <Field className="full" label="Lugar" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
        <TextareaField className="full" label="Descripción" value={f.description} rows={3} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </form>
    </Modal>
  );
}
