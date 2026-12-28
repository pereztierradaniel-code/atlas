import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp, CheckCircle2, Dumbbell, History, Pencil, Plus, Repeat, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { routineSchema } from '@shared/schemas';
import { compareLastTwo, cycleRoutineId, exerciseHistory, plannedSets, restartCycleOn, routineForDate, sessionProgress } from '@shared/logic/gym';
import { mezclarBorradores, validarSerie, type Borrador } from '@shared/logic/gymDrafts';
import { addDays, isoWeekday } from '@shared/time';
import type { Exercise, GymCycle, PlannedSet, Routine, RoutineExercise, SetLog, WorkoutSession } from '@shared/types';
import { ApiError } from '../../lib/api';
import { useGymCycle, useList, useResourceMutations, useSaveGymCycle } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { Badge, Button, Card, DemoBadge, EmptyState, Field, FormError, Modal, ProgressBar, QueryState, SelectField } from '../../components/ui';
import { useToast } from '../../components/Toast';

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

export function GymTab() {
  const prefs = usePrefs();
  const [params, setParams] = useSearchParams();
  const date = params.get('fecha') && /^\d{4}-\d{2}-\d{2}$/.test(params.get('fecha')!) ? params.get('fecha')! : prefs.selectedDate;
  const routines = useList('routines');
  const exercises = useList('exercises');
  const sessions = useList('sessions', { limit: 200 });
  const sets = useList('sets');
  const cycle = useGymCycle();
  const [routineDialog, setRoutineDialog] = useState<{ routine: Routine | null } | null>(null);
  const [cycleDialog, setCycleDialog] = useState(false);
  const [ver, setVer] = useState<{ routine: Routine; date: string | null } | null>(null);

  const irAlDia = (d: string) => {
    prefs.setSelectedDate(d);
    if (params.has('fecha')) setParams({}, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <QueryState queries={[routines, exercises, sessions, sets, cycle]} lines={6}>
      {() => {
        const exMap = new Map(exercises.data!.map((e) => [e.id, e]));
        const planned = routineForDate(routines.data!, date, cycle.data);
        const todaySession = sessions.data!.find((s) => s.date === date && (!planned || s.routineId === planned.id)) ?? sessions.data!.find((s) => s.date === date) ?? null;
        // Si ese dia se empezo otra rutina distinta de la que tocaba, manda la que se esta haciendo.
        const routine = (todaySession?.routineId && routines.data!.find((r) => r.id === todaySession.routineId)) || planned;
        return (
          <div className="grid">
            <SessionCard className="col-8" date={date} routine={routine} routines={routines.data!} session={todaySession} exMap={exMap} allSets={sets.data!} sessions={sessions.data!} />
            <div className="col-4 stack" style={{ gap: 20 }}>
              <CycleCard date={date} cycle={cycle.data ?? null} routines={routines.data!} onEdit={() => setCycleDialog(true)} onVer={(routine, d) => setVer({ routine, date: d })} />
              <Improvements sessions={sessions.data!} sets={sets.data!} exMap={exMap} routine={routine} />
              <Card
                title="Rutinas"
                icon={<Dumbbell size={18} />}
                actions={
                  <Button size="sm" onClick={() => setRoutineDialog({ routine: null })}>
                    <Plus size={14} aria-hidden /> Nueva
                  </Button>
                }
              >
                {routines.data!.length ? (
                  <ul className="list">
                    {routines.data!.map((r) => (
                      <li key={r.id} className="list-item">
                        <div className="grow">
                          <button type="button" className="list-button small" style={{ fontWeight: 600 }} onClick={() => setVer({ routine: r, date: null })}>
                            {r.name}
                          </button>
                          <p className="xsmall faint">{r.weekdays.length ? [...r.weekdays].sort().map((d) => WEEKDAYS[d - 1]).join(' · ') : cycle.data?.routineIds.includes(r.id) ? 'En el ciclo' : 'Sin días'} · {r.exercises.length} ejercicios</p>
                        </div>
                        <DemoBadge show={r.isDemo} />
                        <Button size="sm" variant="ghost" icon aria-label={`Editar ${r.name}`} onClick={() => setRoutineDialog({ routine: r })}>
                          <Pencil size={14} />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="Sin rutinas">Crea tu primera rutina y asígnale días.</EmptyState>
                )}
              </Card>
            </div>
            <SessionHistory className="col-12" sessions={sessions.data!} sets={sets.data!} onAbrir={irAlDia} />
            <RoutinePreview ver={ver} sessions={sessions.data!} sets={sets.data!} exMap={exMap} onClose={() => setVer(null)} />
            <CycleDialog open={cycleDialog} date={date} cycle={cycle.data ?? null} routines={routines.data!} onClose={() => setCycleDialog(false)} />
            <RoutineDialog open={routineDialog !== null} routine={routineDialog?.routine ?? null} exercises={exercises.data!} onClose={() => setRoutineDialog(null)} />
          </div>
        );
      }}
    </QueryState>
  );
}

const claveBorrador = (sessionId: string) => `gym:borrador:${sessionId}`;

function leerBorrador(sessionId: string): { drafts: Borrador[]; quitados: string[] } {
  try {
    const v = JSON.parse(localStorage.getItem(claveBorrador(sessionId)) ?? 'null') as { drafts?: Borrador[]; quitados?: string[] } | null;
    return { drafts: v?.drafts ?? [], quitados: v?.quitados ?? [] };
  } catch {
    return { drafts: [], quitados: [] };
  }
}

/** Solo se guarda en el móvil lo que el servidor no tiene todavía. */
function escribirBorrador(sessionId: string, drafts: Borrador[], quitados: string[]) {
  try {
    const sinGuardar = drafts.filter((d) => d.sessionId === sessionId && !d.saved);
    if (!sinGuardar.length && !quitados.length) localStorage.removeItem(claveBorrador(sessionId));
    else localStorage.setItem(claveBorrador(sessionId), JSON.stringify({ drafts: sinGuardar, quitados }));
  } catch {
    /* sin almacenamiento (modo privado): el borrador vive solo en la pantalla */
  }
}

function SessionCard({
  className,
  date,
  routine,
  routines,
  session,
  exMap,
  allSets,
  sessions,
}: {
  className: string;
  date: string;
  routine: Routine | null;
  routines: Routine[];
  session: WorkoutSession | null;
  exMap: Map<string, Exercise>;
  allSets: SetLog[];
  sessions: WorkoutSession[];
}) {
  const prefs = usePrefs();
  const toast = useToast();
  const sessionM = useResourceMutations('sessions');
  const setM = useResourceMutations('sets');
  const [estado, setEstado] = useState<{ sessionId: string; drafts: Borrador[]; quitados: string[] }>({ sessionId: '', drafts: [], quitados: [] });
  const [newExercise, setNewExercise] = useState('');
  const [chosen, setChosen] = useState('');
  const [guardando, setGuardando] = useState<string[]>([]);
  const enVuelo = useRef(new Set<string>());
  useEffect(() => setChosen(routine?.id ?? ''), [routine?.id, date]);
  const chosenRoutine = routines.find((r) => r.id === chosen) ?? null;
  const sessionId = session?.id ?? '';
  const savedSets = useMemo(() => allSets.filter((s) => s.sessionId === sessionId), [allSets, sessionId]);
  const plan = useMemo(() => (session && routine && session.routineId === routine.id ? routine.exercises : []), [session, routine]);
  // Nunca se pintan los borradores de otra sesión, ni siquiera durante un instante.
  const drafts = estado.sessionId === sessionId ? estado.drafts : [];

  // Ultimo registro real de cada ejercicio (para mostrarlo como referencia, no como dato inventado).
  const lastFor = (exerciseId: string) => {
    const points = exerciseHistory(sessions.filter((s) => s.id !== session?.id && s.date <= date), allSets, exerciseId);
    return points[points.length - 1] ?? null;
  };

  const cambiar = (f: (e: { drafts: Borrador[]; quitados: string[] }) => { drafts?: Borrador[]; quitados?: string[] }) =>
    setEstado((e) => {
      if (e.sessionId !== sessionId) return e;
      const parche = f(e);
      const quitados = parche.quitados ?? e.quitados;
      // Sin volver a mezclar: la lista del servidor puede no traer aún la serie recién guardada.
      const nuevos = parche.drafts ?? e.drafts;
      escribirBorrador(sessionId, nuevos, quitados);
      return { sessionId, drafts: nuevos, quitados };
    });

  useEffect(() => {
    if (!sessionId) return setEstado({ sessionId: '', drafts: [], quitados: [] });
    setEstado((e) => {
      const base = e.sessionId === sessionId ? e : { sessionId, ...leerBorrador(sessionId) };
      return { sessionId, quitados: base.quitados, drafts: mezclarBorradores(base.drafts, { sessionId, saved: savedSets, plan, quitados: base.quitados }) };
    });
  }, [sessionId, savedSets, plan]);

  const start = async () => {
    try {
      await sessionM.create.mutateAsync({ routineId: chosenRoutine?.id ?? null, title: chosenRoutine?.name ?? 'Sesión libre', date, status: 'en_curso', notes: null });
    } catch (e) {
      toast.show((e as Error).message, 'error');
    }
  };

  const saveSet = async (d: Borrador, completed: boolean) => {
    if (!session) return;
    const hueco = d.key; // cada fila por separado, aunque haya series repetidas
    if (enVuelo.current.has(hueco)) return;
    const v = validarSerie(d.reps, d.weight);
    if ('error' in v) return toast.show(v.error, 'error');
    if (completed && v.sinPeso && !window.confirm('No has puesto peso. ¿Guardar la serie con 0 kg?')) return;
    enVuelo.current.add(hueco);
    setGuardando([...enVuelo.current]);
    try {
      const data = { reps: v.reps, weight: v.weight, completed };
      const row = d.saved
        ? await setM.update.mutateAsync({ id: d.saved.id, data })
        : await setM.create.mutateAsync({ sessionId: session.id, exerciseId: d.exerciseId, setNumber: d.setNumber, ...data });
      // Se marca como guardada ya, sin esperar a la recarga: un segundo toque actualiza, no duplica.
      cambiar((e) => ({
        drafts: e.drafts.map((x) => (x.key === d.key ? { ...x, tocada: false, saved: row as SetLog, reps: String(v.reps), weight: String(v.weight) } : x)),
      }));
    } catch (e) {
      toast.show(e instanceof ApiError ? e.message : 'No se pudo guardar la serie. Lo escrito se conserva.', 'error');
    } finally {
      enVuelo.current.delete(hueco);
      setGuardando([...enVuelo.current]);
    }
  };

  const escribir = (key: string, campo: 'reps' | 'weight', valor: string) =>
    cambiar((e) => ({ drafts: e.drafts.map((x) => (x.key === key ? { ...x, [campo]: valor, tocada: true } : x)) }));

  const quitarSerie = async (d: Borrador) => {
    if (d.saved) {
      if (!window.confirm(`¿Borrar la serie ${d.setNumber}?`)) return;
      try {
        await setM.remove.mutateAsync(d.saved.id);
      } catch {
        return;
      }
    }
    cambiar((e) => ({ drafts: e.drafts.filter((x) => x.key !== d.key), quitados: [...e.quitados, `${d.exerciseId}#${d.setNumber}`] }));
  };

  const quitarEjercicio = async (exerciseId: string, nombre: string, rows: Borrador[]) => {
    const guardadas = rows.filter((r) => r.saved);
    if (!window.confirm(`¿Quitar ${nombre} de esta sesión?${guardadas.length ? ` Se borran sus ${guardadas.length} series guardadas.` : ''}`)) return;
    try {
      for (const r of guardadas) await setM.remove.mutateAsync(r.saved!.id);
    } catch {
      return;
    }
    cambiar((e) => ({ drafts: e.drafts.filter((x) => x.exerciseId !== exerciseId), quitados: [...e.quitados, exerciseId] }));
  };

  const nuevaSerie = (exerciseId: string, rows: Borrador[]) => {
    const n = Math.max(0, ...rows.map((r) => r.setNumber)) + 1;
    const ref = rows[rows.length - 1];
    cambiar((e) => ({
      drafts: [...e.drafts, { key: `${sessionId}-${exerciseId}#${n}`, sessionId, exerciseId, setNumber: n, reps: ref?.reps ?? '8', weight: ref?.weight ?? '' }],
      quitados: e.quitados.filter((q) => q !== exerciseId && q !== `${exerciseId}#${n}`),
    }));
  };

  const anadirEjercicio = () => {
    const rows = drafts.filter((x) => x.exerciseId === newExercise);
    const n = Math.max(0, ...rows.map((x) => x.setNumber)) + 1;
    const ultimo = lastFor(newExercise);
    cambiar((e) => ({
      drafts: [...e.drafts, { key: `${sessionId}-${newExercise}#${n}`, sessionId, exerciseId: newExercise, setNumber: n, reps: ultimo ? String(ultimo.repsAtTop) : '8', weight: ultimo ? String(ultimo.topWeight) : '' }],
      quitados: e.quitados.filter((q) => q !== newExercise && !q.startsWith(`${newExercise}#`)),
    }));
    setNewExercise('');
  };

  const finalizar = () => {
    if (!session) return;
    if (session.status !== 'completada') {
      const hechas = drafts.filter((d) => d.saved?.completed).length;
      const faltan = drafts.length - hechas;
      if (!window.confirm(`¿Finalizar la sesión? ${hechas} series hechas${faltan ? ` y ${faltan} sin hacer` : ''}.`)) return;
    }
    sessionM.update.mutate({ id: session.id, data: { status: session.status === 'completada' ? 'en_curso' : 'completada' } });
  };

  const descartar = async () => {
    if (!session || !window.confirm(`¿Descartar «${session.title}»? Se borra la sesión con sus ${savedSets.length} series.`)) return;
    try {
      await sessionM.remove.mutateAsync(session.id);
      localStorage.removeItem(claveBorrador(session.id));
    } catch {
      /* el aviso ya lo enseña la mutación */
    }
  };

  const grouped = useMemo(() => {
    const m = new Map<string, Borrador[]>();
    for (const d of drafts) m.set(d.exerciseId, [...(m.get(d.exerciseId) ?? []), d]);
    const order = routine?.exercises.map((e) => e.exerciseId) ?? [];
    return [...m].sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }, [drafts, routine]);

  const progress = sessionProgress(drafts.map((d) => ({ completed: Boolean(d.saved?.completed) })));
  const title = session?.title ?? routine?.name;

  return (
    <Card
      className={className}
      title={title ?? 'Sin rutina para este día'}
      subtitle={`${prefs.dateLong(date)}${routine ? '' : ' · no hay rutina programada'}`}
      icon={<Dumbbell size={18} />}
      accent
      actions={
        <>
          <DemoBadge show={session?.isDemo ?? routine?.isDemo} />
          {session && (
            <Badge tone={session.status === 'completada' ? 'green' : 'blue'}>{session.status === 'completada' ? 'Completada' : 'En curso'}</Badge>
          )}
        </>
      }
    >
      {!session ? (
        <EmptyState
          title={routine ? `Rutina programada: ${routine.name}` : 'No hay rutina programada'}
          icon={<Dumbbell size={22} />}
          action={
            <div className="row-wrap" style={{ justifyContent: 'center', alignItems: 'flex-end' }}>
              {routines.length > 0 && (
                <SelectField label="Hoy hago" value={chosen} onChange={(e) => setChosen(e.target.value)} style={{ minWidth: 200 }}>
                  <option value="">Sesión libre</option>
                  {routines.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                      {r.id === routine?.id ? ' (la que toca)' : ''}
                    </option>
                  ))}
                </SelectField>
              )}
              <Button variant="primary" onClick={start} loading={sessionM.create.isPending}>
                {chosenRoutine ? 'Empezar sesión' : 'Empezar sesión libre'}
              </Button>
            </div>
          }
        >
          {routine ? `${routine.exercises.length} ejercicios. Las series se guardan cuando las confirmas.` : 'Día de descanso o sin rutina. Puedes elegir una y entrenar igual.'}
        </EmptyState>
      ) : (
        <div className="stack" style={{ gap: 16 }}>
          <div className="stack" style={{ gap: 6 }}>
            <div className="spread small">
              <span className="muted">Progreso del entrenamiento</span>
              <span className="num">
                {progress.done}/{progress.total} series · {prefs.pct(progress.pct)}
              </span>
            </div>
            <ProgressBar value={progress.pct} tone="blue" label="Progreso del entrenamiento" />
          </div>

          {grouped.map(([exerciseId, rows]) => {
            const ex = exMap.get(exerciseId);
            const nombre = ex?.name ?? 'Ejercicio';
            const last = lastFor(exerciseId);
            const allDone = rows.every((r) => r.saved?.completed);
            const note = routine?.exercises.find((re) => re.exerciseId === exerciseId)?.note;
            return (
              <div key={exerciseId} className="gym-ejercicio">
                <div className="gym-ejercicio-cabecera">
                  <p style={{ fontWeight: 600 }} className="row">
                    {allDone && <CheckCircle2 size={16} color="var(--green)" aria-label="Ejercicio completado" />}
                    {nombre}
                  </p>
                  <Button size="sm" variant="ghost" icon aria-label={`Quitar ${nombre} de la sesión`} onClick={() => quitarEjercicio(exerciseId, nombre, rows)}>
                    <Trash2 size={15} />
                  </Button>
                </div>
                <p className="xsmall faint">
                  {last ? `Último: ${last.topWeight} kg${last.repsAtTop ? ` × ${last.repsAtTop}` : ' (dropset)'} (${prefs.dateShort(last.date)})` : 'Sin registros previos'}
                  {note && ` · ${note}`}
                </p>
                <div className="set-row xsmall faint" aria-hidden>
                  <span>Serie</span>
                  <span>Reps</span>
                  <span>Kg</span>
                  <span />
                </div>
                {rows.map((d) => {
                  const hecha = Boolean(d.saved?.completed);
                  const ocupada = guardando.includes(d.key);
                  return (
                    <div key={d.key} className="set-row" data-hecha={hecha || undefined}>
                      <span className="small num" title={d.warmup ? 'Serie de calentamiento' : undefined}>
                        #{d.setNumber}
                        {d.warmup && <span className="xsmall text-orange"> C</span>}
                        {d.label && <span className="xsmall faint set-etiqueta">{d.label}</span>}
                      </span>
                      <input className="input num" type="text" inputMode="numeric" aria-label={`Repeticiones serie ${d.setNumber} de ${nombre}`} value={d.reps} onChange={(e) => escribir(d.key, 'reps', e.target.value)} />
                      <input className="input num" type="text" inputMode="decimal" aria-label={`Peso serie ${d.setNumber} de ${nombre}`} value={d.weight} onChange={(e) => escribir(d.key, 'weight', e.target.value)} />
                      <div className="set-acciones">
                        {!hecha || d.tocada ? (
                          <Button size="sm" variant="primary" loading={ocupada} onClick={() => saveSet(d, true)} aria-label={`Guardar y completar serie ${d.setNumber} de ${nombre}`}>
                            Guardar
                          </Button>
                        ) : (
                          <Button size="sm" icon loading={ocupada} onClick={() => saveSet(d, false)} aria-label={`Desmarcar serie ${d.setNumber}`} title="Hecha. Toca para desmarcar">
                            <CheckCircle2 size={16} color="var(--green)" />
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" icon aria-label={`Borrar serie ${d.setNumber} de ${nombre}`} onClick={() => quitarSerie(d)}>
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    </div>
                  );
                })}
                <Button size="sm" variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => nuevaSerie(exerciseId, rows)}>
                  <Plus size={13} aria-hidden /> Añadir serie
                </Button>
              </div>
            );
          })}

          <div className="row-wrap">
            <SelectField label="Añadir ejercicio a la sesión" value={newExercise} onChange={(e) => setNewExercise(e.target.value)} style={{ minWidth: 220 }}>
              <option value="">Elige…</option>
              {[...exMap.values()].map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </SelectField>
            <Button style={{ alignSelf: 'flex-end' }} disabled={!newExercise} onClick={anadirEjercicio}>
              Añadir
            </Button>
          </div>

          <div className="spread">
            <Button variant="ghost" onClick={descartar}>
              <Trash2 size={14} aria-hidden /> Descartar sesión
            </Button>
            <Button variant={session.status === 'completada' ? 'default' : 'primary'} onClick={finalizar}>
              {session.status === 'completada' ? 'Reabrir sesión' : 'Finalizar sesión'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** La rutina de cualquier día, con el último peso de cada ejercicio, sin empezar nada. */
function RoutinePreview({ ver, sessions, sets, exMap, onClose }: { ver: { routine: Routine; date: string | null } | null; sessions: WorkoutSession[]; sets: SetLog[]; exMap: Map<string, Exercise>; onClose: () => void }) {
  const prefs = usePrefs();
  return (
    <Modal open={ver !== null} onClose={onClose} title={ver ? `${ver.routine.name}${ver.date ? ` · ${prefs.dateShort(ver.date)}` : ''}` : ''}>
      <ul className="list">
        {ver?.routine.exercises.map((re) => {
          const points = exerciseHistory(sessions, sets, re.exerciseId);
          const last = points[points.length - 1];
          return (
            <li key={re.exerciseId} className="list-item">
              <div className="grow stack" style={{ gap: 4 }}>
                <p className="small" style={{ fontWeight: 600 }}>
                  {exMap.get(re.exerciseId)?.name ?? 'Ejercicio'}
                </p>
                <p className="xsmall muted num">
                  {plannedSets(re)
                    .map((p) => `${p.reps}${p.weight === null ? '' : `×${p.weight} kg`}`)
                    .join(' · ')}
                </p>
                <p className="xsmall faint">{last ? `Último: ${last.topWeight} kg${last.repsAtTop ? ` × ${last.repsAtTop}` : ' (dropset)'} (${prefs.dateShort(last.date)})` : 'Sin registros previos'}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

function Improvements({ sessions, sets, exMap, routine }: { sessions: WorkoutSession[]; sets: SetLog[]; exMap: Map<string, Exercise>; routine: Routine | null }) {
  const exerciseIds = routine ? routine.exercises.map((e) => e.exerciseId) : [...new Set(sets.map((s) => s.exerciseId))].slice(0, 6);
  const rows = exerciseIds
    .map((id) => ({ id, cmp: compareLastTwo(exerciseHistory(sessions, sets, id)) }))
    .filter((r) => r.cmp);
  const labels = { peso: 'Peso máx.', repeticiones: 'Reps al peso máx.', volumen: 'Volumen' } as const;
  const units = { peso: 'kg', repeticiones: '', volumen: 'kg' } as const;
  return (
    <Card title="Mejoras registradas" subtitle="Última sesión frente a la anterior, solo con series guardadas" icon={<TrendingUp size={18} />} tone="green">
      {rows.length ? (
        <ul className="list">
          {rows.map(({ id, cmp }) => (
            <li key={id} className="list-item" style={{ alignItems: 'flex-start' }}>
              <div className="grow stack" style={{ gap: 4 }}>
                <p className="small" style={{ fontWeight: 600 }}>
                  {exMap.get(id)?.name}
                </p>
                {cmp!.map((c) => (
                  <p key={c.kind} className="xsmall row" style={{ gap: 6 }}>
                    <span className="muted" style={{ width: 120 }}>
                      {labels[c.kind]}
                    </span>
                    <span className="num">
                      {c.previous} → {c.current} {units[c.kind]}
                    </span>
                    {c.delta > 0 ? (
                      <span className="text-green row" style={{ gap: 2 }}>
                        <TrendingUp size={12} aria-hidden /> +{c.delta}
                      </span>
                    ) : c.delta < 0 ? (
                      <span className="text-orange row" style={{ gap: 2 }}>
                        <TrendingDown size={12} aria-hidden /> {c.delta}
                      </span>
                    ) : (
                      <span className="faint">igual</span>
                    )}
                  </p>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Sin comparaciones todavía">Hacen falta al menos dos sesiones registradas del mismo ejercicio.</EmptyState>
      )}
    </Card>
  );
}

function SessionHistory({ className, sessions, sets, onAbrir }: { className: string; sessions: WorkoutSession[]; sets: SetLog[]; onAbrir: (date: string) => void }) {
  const prefs = usePrefs();
  const sessionM = useResourceMutations('sessions');
  const recent = sessions.slice(0, 10);
  return (
    <Card className={className} title="Historial de sesiones" icon={<History size={18} />}>
      {recent.length ? (
        <ul className="list">
          {recent.map((s) => {
            const own = sets.filter((x) => x.sessionId === s.id && x.completed);
            return (
              <li key={s.id} className="list-item">
                <button type="button" className="list-button grow" onClick={() => onAbrir(s.date)} aria-label={`Abrir ${s.title} del ${prefs.dateShort(s.date)}`}>
                  <span className="small" style={{ fontWeight: 600, display: 'block' }}>
                    {prefs.dateShort(s.date)} · {s.title} <DemoBadge show={s.isDemo} />
                  </span>
                  <span className="xsmall faint num">
                    {own.length} series · {prefs.number(own.reduce((acc, x) => acc + x.reps * x.weight, 0))} kg · {s.status === 'completada' ? 'Completada' : 'En curso'}
                  </span>
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon
                  aria-label={`Borrar ${s.title} del ${prefs.dateShort(s.date)}`}
                  onClick={() => {
                    if (window.confirm(`¿Borrar la sesión «${s.title}» del ${prefs.dateShort(s.date)} con todas sus series?`)) sessionM.remove.mutate(s.id);
                  }}
                >
                  <Trash2 size={14} />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title="Sin sesiones registradas" />
      )}
    </Card>
  );
}

function CycleCard({ date, cycle, routines, onEdit, onVer }: { date: string; cycle: GymCycle | null; routines: Routine[]; onEdit: () => void; onVer: (routine: Routine, date: string) => void }) {
  const prefs = usePrefs();
  const nameOf = (id: string | null) => routines.find((r) => r.id === id)?.name ?? null;
  const active = cycle && cycle.routineIds.length > 0;
  return (
    <Card
      title="Ciclo rotativo"
      subtitle={active ? `Días de entreno: ${[...cycle.trainingWeekdays].sort().map((d) => WEEKDAYS[d - 1]).join(' · ')}` : 'Las rutinas rotan en cada día de entreno'}
      icon={<Repeat size={18} />}
      actions={
        <Button size="sm" onClick={onEdit}>
          <Pencil size={14} aria-hidden /> {active ? 'Editar' : 'Configurar'}
        </Button>
      }
    >
      {active ? (
        <ul className="list">
          {Array.from({ length: 7 }, (_, i) => addDays(date, i)).map((d) => {
            const name = nameOf(cycleRoutineId(cycle, d));
            return (
              <li key={d} className="list-item">
                <span className="small grow" style={{ fontWeight: d === date ? 600 : 400 }}>
                  {prefs.dateShort(d)}
                </span>
                {name ? (
                  <button type="button" className="list-button small gym-ver" onClick={() => onVer(routines.find((r) => r.name === name)!, d)}>
                    {name} ›
                  </button>
                ) : (
                  <span className="xsmall faint">Descanso</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title="Sin ciclo">Elige el orden de tus rutinas y los días que entrenas.</EmptyState>
      )}
    </Card>
  );
}

function CycleDialog({ open, date, cycle, routines, onClose }: { open: boolean; date: string; cycle: GymCycle | null; routines: Routine[]; onClose: () => void }) {
  const save = useSaveGymCycle();
  const [order, setOrder] = useState<string[]>([]);
  const [days, setDays] = useState<number[]>([]);
  const [refDate, setRefDate] = useState(date);
  const [refRoutine, setRefRoutine] = useState('');
  const [add, setAdd] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setOrder(cycle?.routineIds ?? []);
    setDays(cycle?.trainingWeekdays ?? [1, 2, 3, 5, 6]);
    setRefDate(date);
    setRefRoutine((cycle && cycleRoutineId(cycle, date)) ?? cycle?.routineIds[0] ?? '');
  }, [open, cycle, date]);

  const move = (i: number, delta: number) =>
    setOrder((xs) => {
      const j = i + delta;
      if (j < 0 || j >= xs.length) return xs;
      const copy = [...xs];
      [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      return copy;
    });

  const submit = async () => {
    if (!order.length) return setError('Añade al menos una rutina al ciclo');
    if (!days.length) return setError('Elige al menos un día de entreno');
    if (!days.includes(isoWeekday(refDate))) return setError('El día de referencia tiene que ser un día de entreno');
    const routineId = order.includes(refRoutine) ? refRoutine : order[0]!;
    try {
      await save.mutateAsync(restartCycleOn({ routineIds: order, trainingWeekdays: days, anchorDate: refDate }, refDate, routineId));
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const nameOf = (id: string) => routines.find((r) => r.id === id)?.name ?? 'Rutina';
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ciclo rotativo"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={submit} loading={save.isPending}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={error} />
      <p className="small muted">Las rutinas se suceden en este orden cada día de entreno, sin atarse al día de la semana. Si un día cambias, reajusta aquí qué toca y el resto sigue en orden.</p>
      <div className="stack">
        <span className="label xsmall muted">Orden de las rutinas</span>
        {order.map((id, i) => (
          <div key={id} className="row" style={{ gap: 6 }}>
            <span className="small num faint" style={{ width: 18 }}>
              {i + 1}.
            </span>
            <span className="small grow">{nameOf(id)}</span>
            <Button size="sm" variant="ghost" icon aria-label={`Subir ${nameOf(id)}`} disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp size={14} />
            </Button>
            <Button size="sm" variant="ghost" icon aria-label={`Bajar ${nameOf(id)}`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown size={14} />
            </Button>
            <Button size="sm" variant="ghost" icon aria-label={`Quitar ${nameOf(id)} del ciclo`} onClick={() => setOrder((xs) => xs.filter((x) => x !== id))}>
              <Trash2 size={14} />
            </Button>
          </div>
        ))}
        <div className="row-wrap" style={{ alignItems: 'flex-end' }}>
          <SelectField label="Añadir rutina" value={add} onChange={(e) => setAdd(e.target.value)} style={{ minWidth: 200 }}>
            <option value="">Elige…</option>
            {routines
              .filter((r) => !order.includes(r.id))
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
          </SelectField>
          <Button
            disabled={!add}
            onClick={() => {
              setOrder((xs) => [...xs, add]);
              if (!refRoutine) setRefRoutine(add);
              setAdd('');
            }}
          >
            Añadir
          </Button>
        </div>
      </div>
      <div className="field">
        <span className="label">Días de entreno</span>
        <div className="row-wrap" role="group" aria-label="Días de entreno">
          {WEEKDAYS.map((d, i) => (
            <Button key={d} size="sm" variant={days.includes(i + 1) ? 'primary' : 'default'} aria-pressed={days.includes(i + 1)} onClick={() => setDays((w) => (w.includes(i + 1) ? w.filter((x) => x !== i + 1) : [...w, i + 1]))}>
              {d}
            </Button>
          ))}
        </div>
      </div>
      <div className="form-grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
        <Field label="Día de referencia" type="date" value={refDate} onChange={(e) => setRefDate(e.target.value)} />
        <SelectField label="Ese día toca" value={refRoutine} onChange={(e) => setRefRoutine(e.target.value)}>
          {order.map((id) => (
            <option key={id} value={id}>
              {nameOf(id)}
            </option>
          ))}
        </SelectField>
      </div>
    </Modal>
  );
}

interface PlanRow {
  reps: string;
  weight: string;
  warmup: boolean;
  label: string;
}

interface RoutineRow {
  exerciseId: string;
  sets: string;
  reps: string;
  weight: string;
  note: string;
  /** null = todas las series iguales (sets x reps x peso). */
  plan: PlanRow[] | null;
}

const toPlanRow = (p: PlannedSet): PlanRow => ({ reps: String(p.reps), weight: p.weight === null ? '' : String(p.weight), warmup: p.warmup, label: p.label ?? '' });

function toRow(e: RoutineExercise): RoutineRow {
  return {
    exerciseId: e.exerciseId,
    sets: String(e.sets),
    reps: String(e.reps),
    weight: e.weight === null ? '' : String(e.weight),
    note: e.note ?? '',
    plan: e.plan?.length ? e.plan.map(toPlanRow) : null,
  };
}

function fromRow(r: RoutineRow) {
  const num = (v: string) => (v === '' ? null : Number(v));
  const note = r.note.trim() || null;
  if (!r.plan) return { exerciseId: r.exerciseId, sets: Number(r.sets), reps: Number(r.reps), weight: num(r.weight), note };
  const plan = r.plan.map((p) => ({ reps: Number(p.reps), weight: num(p.weight), warmup: p.warmup, label: p.label.trim() || null }));
  const first = plan.find((p) => !p.warmup) ?? plan[0];
  return { exerciseId: r.exerciseId, sets: plan.length, reps: first?.reps ?? 1, weight: first?.weight ?? null, note, plan };
}

function RoutineDialog({ open, routine, exercises, onClose }: { open: boolean; routine: Routine | null; exercises: Exercise[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { create, update, remove } = useResourceMutations('routines');
  const exM = useResourceMutations('exercises');
  const [name, setName] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [rows, setRows] = useState<RoutineRow[]>([]);
  const [newEx, setNewEx] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setName(routine?.name ?? '');
    setWeekdays(routine?.weekdays ?? []);
    setRows(routine?.exercises.map(toRow) ?? []);
  }, [open, routine]);

  const setRow = (i: number, patch: Partial<RoutineRow>) => setRows((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setPlan = (i: number, k: number, patch: Partial<PlanRow>) => setRows((xs) => xs.map((x, j) => (j === i && x.plan ? { ...x, plan: x.plan.map((p, m) => (m === k ? { ...p, ...patch } : p)) } : x)));

  const save = async () => {
    const payload = { name, weekdays, exercises: rows.map(fromRow) };
    const r = routineSchema.safeParse(payload);
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'Datos no válidos');
    try {
      if (routine) await update.mutateAsync({ id: routine.id, data: payload });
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
      wide
      title={routine ? 'Editar rutina' : 'Nueva rutina'}
      footer={
        <>
          {routine && (
            <Button
              variant="danger"
              style={{ marginRight: 'auto' }}
              onClick={async () => {
                if (!window.confirm('¿Eliminar la rutina? Las sesiones registradas se conservan.')) return;
                await remove.mutateAsync(routine.id);
                void qc.invalidateQueries({ queryKey: ['gymCycle'] });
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
      <FormError message={error} />
      <Field label="Título de la rutina" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="field">
        <span className="label">Días fijos (déjalo vacío si va en el ciclo rotativo)</span>
        <div className="row-wrap" role="group" aria-label="Días de la semana">
          {WEEKDAYS.map((d, i) => (
            <Button key={d} size="sm" variant={weekdays.includes(i + 1) ? 'primary' : 'default'} aria-pressed={weekdays.includes(i + 1)} onClick={() => setWeekdays((w) => (w.includes(i + 1) ? w.filter((x) => x !== i + 1) : [...w, i + 1]))}>
              {d}
            </Button>
          ))}
        </div>
      </div>
      <div className="stack">
        <span className="label xsmall muted">Ejercicios</span>
        {rows.map((r, i) => (
          <div key={i} className="stack" style={{ gap: 8, padding: 10, borderRadius: 10, border: '1px solid var(--border)' }}>
            <div className="form-grid rutina-fila" style={{ gridTemplateColumns: r.plan ? 'minmax(0,2fr) minmax(0,2fr) auto auto' : 'minmax(0,2fr) repeat(3,minmax(0,1fr)) minmax(0,2fr) auto auto', alignItems: 'end' }}>
              <SelectField label="Ejercicio" value={r.exerciseId} onChange={(e) => setRow(i, { exerciseId: e.target.value })}>
                {exercises.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </SelectField>
              {!r.plan && (
                <>
                  <Field label="Series" type="number" min={1} value={r.sets} onChange={(e) => setRow(i, { sets: e.target.value })} />
                  <Field label="Reps" type="number" min={1} value={r.reps} onChange={(e) => setRow(i, { reps: e.target.value })} />
                  <Field label="Peso objetivo" type="number" min={0} step={0.5} value={r.weight} onChange={(e) => setRow(i, { weight: e.target.value })} />
                </>
              )}
              <Field label="Nota" placeholder="p. ej. peso por lado" value={r.note} onChange={(e) => setRow(i, { note: e.target.value })} />
              <Button
                size="sm"
                onClick={() =>
                  setRow(i, {
                    plan: r.plan
                      ? null
                      : Array.from({ length: Math.max(1, Number(r.sets) || 1) }, () => ({ reps: r.reps, weight: r.weight, warmup: false, label: '' })),
                  })
                }
              >
                {r.plan ? 'Series iguales' : 'Serie a serie'}
              </Button>
              <Button variant="ghost" icon aria-label="Quitar ejercicio" onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))}>
                <Trash2 size={15} />
              </Button>
            </div>
            {r.plan && (
              <div className="stack" style={{ gap: 6 }}>
                {r.plan.map((p, k) => (
                  <div key={k} className="form-grid rutina-serie" style={{ gridTemplateColumns: '28px repeat(2,minmax(0,1fr)) minmax(0,1.5fr) auto auto', alignItems: 'end' }}>
                    <span className="small num faint" style={{ paddingBottom: 8 }}>
                      #{k + 1}
                    </span>
                    <Field label="Reps" type="number" min={1} value={p.reps} onChange={(e) => setPlan(i, k, { reps: e.target.value })} />
                    <Field label="Peso (kg)" type="number" min={0} step={0.5} value={p.weight} onChange={(e) => setPlan(i, k, { weight: e.target.value })} />
                    <Field label="Etiqueta" placeholder="Arriba, Brazo izq.…" value={p.label} onChange={(e) => setPlan(i, k, { label: e.target.value })} />
                    <label className="row xsmall" style={{ gap: 4, paddingBottom: 8 }}>
                      <input type="checkbox" checked={p.warmup} onChange={(e) => setPlan(i, k, { warmup: e.target.checked })} /> Calentamiento
                    </label>
                    <Button variant="ghost" icon aria-label={`Quitar serie ${k + 1}`} disabled={r.plan!.length === 1} onClick={() => setRow(i, { plan: r.plan!.filter((_, m) => m !== k) })}>
                      <Trash2 size={14} />
                    </Button>
                  </div>
                ))}
                <Button size="sm" variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setRow(i, { plan: [...r.plan!, { ...r.plan![r.plan!.length - 1]!, warmup: false, label: '' }] })}>
                  <Plus size={13} aria-hidden /> Añadir serie
                </Button>
              </div>
            )}
          </div>
        ))}
        <div className="row-wrap">
          <Button size="sm" disabled={!exercises.length} onClick={() => setRows((xs) => [...xs, { exerciseId: exercises[0]!.id, sets: '3', reps: '10', weight: '', note: '', plan: null }])}>
            <Plus size={13} aria-hidden /> Añadir ejercicio
          </Button>
          <input className="input" style={{ width: 200, minHeight: 32 }} placeholder="Nuevo ejercicio…" aria-label="Nombre del nuevo ejercicio" value={newEx} onChange={(e) => setNewEx(e.target.value)} />
          <Button
            size="sm"
            disabled={!newEx.trim()}
            onClick={async () => {
              try {
                const e = await exM.create.mutateAsync({ name: newEx.trim(), muscleGroup: null });
                setRows((xs) => [...xs, { exerciseId: e.id, sets: '3', reps: '10', weight: '', note: '', plan: null }]);
                setNewEx('');
              } catch (err) {
                setError((err as Error).message);
              }
            }}
          >
            Crear ejercicio
          </Button>
        </div>
      </div>
    </Modal>
  );
}
