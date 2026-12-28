// Daily tasks (rediseño 2026-12, DISENO §5.3): cuadrícula de 14 días, anillo de hoy y mapa de calor de 26 semanas.
// Pulsar una celda la marca a mano; en las automáticas, pulsar otra vez una marca manual vuelve a lo automático.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { AUTO_RULES, AUTO_RULE_LABEL, dailyLevel, streak, type AutoRule, type DailyResponse, type DailyTask } from '@shared/logic/daily';
import { weekStart } from '@shared/logic/funnel';
import { addDays } from '@shared/time';
import { api, qs } from '../../lib/api';
import { usePrefs } from '../../lib/prefs';
import { useToast } from '../../components/Toast';
import { Button, ErrorState, Ring, Skeleton } from '../../components/ui';

const SEMANAS = 26;
const dowFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'narrow', timeZone: 'UTC' });
const mesFmt = new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' });
const largaFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const utc = (d: string) => new Date(`${d}T12:00:00Z`);

export function useDaily(from: string, to: string) {
  return useQuery({ queryKey: ['daily', from, to], queryFn: () => api.get<DailyResponse>(`/daily${qs({ from, to })}`) });
}

export function DailyTab() {
  const prefs = usePrefs();
  const today = prefs.today();
  const from = addDays(weekStart(today), -(SEMANAS - 1) * 7);
  const q = useDaily(from, today);
  const qc = useQueryClient();
  const toast = useToast();
  const [editando, setEditando] = useState(false);

  const marcar = useMutation({
    mutationFn: (v: { taskId: string; date: string; done: boolean | null }) => api.put('/daily/check', v),
    onMutate: (v) => {
      // Optimista: total, anillo y día de hoy cambian a la vez.
      const key = ['daily', from, today];
      const prev = qc.getQueryData<DailyResponse>(key);
      if (prev && v.done !== null) {
        qc.setQueryData<DailyResponse>(key, {
          ...prev,
          days: prev.days.map((d) => {
            if (d.date !== v.date) return d;
            const checks = { ...d.checks, [v.taskId]: { done: v.done!, origin: 'manual' as const } };
            return { ...d, checks, done: Object.values(checks).filter((c) => c.done).length };
          }),
        });
      }
      return { prev };
    },
    onError: (e: Error, _v, c) => {
      if (c?.prev) qc.setQueryData(['daily', from, today], c.prev);
      toast.show(e.message, 'error');
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['daily'] }),
  });

  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton height={420} />;

  const { tasks, days } = q.data;
  const total = tasks.length;
  const hoy = days.at(-1)!;
  const pct = total ? Math.round((hoy.done / total) * 100) : 0;
  const racha = streak(days, total);

  return (
    <div className="daily stack">
      <p className="daily-lead">
        Hoy llevas{' '}
        <b>
          {hoy.done} de {total}
        </b>
        . {racha > 0 ? `Llevas ${racha} ${racha === 1 ? 'día' : 'días'} seguidos con la mitad o más.` : 'Hoy puede empezar una racha.'}
      </p>
      <div className="daily-top">
        <section className="card daily-hoy">
          <h2 className="card-title">Hoy</h2>
          <Ring value={total ? pct : null} size={168} stroke={13} tone="blue" label="Daily tasks de hoy" sub={`${hoy.done} de ${total}`} />
          <Button variant="ghost" size="sm" onClick={() => setEditando((v) => !v)} aria-expanded={editando}>
            <Pencil size={15} aria-hidden /> {editando ? 'Cerrar edición' : 'Editar la lista'}
          </Button>
        </section>
        <Cuadricula tasks={tasks} days={days.slice(-14)} onMarcar={(v) => marcar.mutate(v)} />
      </div>
      {editando && <EditarLista tasks={tasks} />}
      <MapaCalor days={days} total={total} today={today} from={from} />
    </div>
  );
}

function Cuadricula({ tasks, days, onMarcar }: { tasks: DailyTask[]; days: DailyResponse['days']; onMarcar: (v: { taskId: string; date: string; done: boolean | null }) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Abierta por el día de hoy (a la derecha).
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  const hoy = days.at(-1)?.date;
  if (!tasks.length) {
    return (
      <section className="card">
        <p className="muted">Nada por aquí. Pulsa «Editar la lista» para añadir tus tareas diarias.</p>
      </section>
    );
  }
  return (
    <section className="card daily-cuad">
      <div className="card-head">
        <div>
          <h2 className="card-title">Las de cada día</h2>
          <p className="card-subtitle">Pulsa una celda para marcarla. Las «auto» se marcan solas con tus datos.</p>
        </div>
      </div>
      <div className="scrollx" ref={scroller}>
        <table className="cuad">
          <thead>
            <tr>
              <th scope="col">Tarea</th>
              {days.map((d) => (
                <th key={d.date} scope="col" className={d.date === hoy ? 'hoy' : undefined} aria-label={largaFmt.format(utc(d.date))}>
                  <span>{dowFmt.format(utc(d.date)).toUpperCase()}</span>
                  {Number(d.date.slice(8))}
                </th>
              ))}
              <th scope="col">14 días</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => {
              const hechas = days.filter((d) => d.checks[t.id]?.done).length;
              return (
                <tr key={t.id}>
                  <th scope="row">
                    {t.title}
                    {t.autoRule && (
                      <small className="auto" title={`Se marca sola: ${AUTO_RULE_LABEL[t.autoRule]}`}>
                        auto
                      </small>
                    )}
                  </th>
                  {days.map((d) => {
                    const c = d.checks[t.id] ?? { done: false, origin: null };
                    const vuelve = t.autoRule && c.origin === 'manual';
                    const dia = largaFmt.format(utc(d.date));
                    return (
                      <td key={d.date} className={d.date === hoy ? 'hoy' : undefined}>
                        <button
                          type="button"
                          className={`celda${c.done ? ' on' : ''}${c.origin === 'auto' ? ' es-auto' : ''}`}
                          style={{ ['--o' as string]: 0.45 + (hechas / days.length) * 0.55 }}
                          aria-pressed={c.done}
                          aria-label={`${t.title}, ${dia}${c.origin === 'auto' ? ', marcada sola' : ''}${vuelve ? '. Pulsa para volver a lo automático' : ''}`}
                          onClick={() => onMarcar({ taskId: t.id, date: d.date, done: vuelve ? null : !c.done })}
                        >
                          <Check size={14} aria-hidden />
                        </button>
                      </td>
                    );
                  })}
                  <td className="tot">{Math.round((hechas / days.length) * 100)} %</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MapaCalor({ days, total, today, from }: { days: DailyResponse['days']; total: number; today: string; from: string }) {
  const porFecha = useMemo(() => new Map(days.map((d) => [d.date, d.done])), [days]);
  const celdas = Array.from({ length: SEMANAS * 7 }, (_, i) => addDays(from, i));
  const meses: { t: string; col: number }[] = [];
  for (let w = 0; w < SEMANAS; w++) {
    const lunes = addDays(from, w * 7);
    const m = mesFmt.format(utc(lunes)).replace('.', '');
    if (!meses.length || meses.at(-1)!.t !== m) meses.push({ t: m, col: w + 1 });
  }
  if (meses.length > 1 && meses[1]!.col - meses[0]!.col < 2) meses.shift();
  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Últimos seis meses</h2>
          <p className="card-subtitle">Cuántas completas cada día</p>
        </div>
      </div>
      <div className="scrollx">
        <div className="calor">
          <div className="meses" aria-hidden>
            {meses.map((m) => (
              <span key={m.col} style={{ gridColumn: m.col }}>
                {m.t}
              </span>
            ))}
          </div>
          <div className="cal" role="img" aria-label={`Mapa de calor de daily tasks de las últimas ${SEMANAS} semanas`}>
            {celdas.map((date) => {
              const futuro = date > today;
              const v = porFecha.get(date) ?? 0;
              const tip = futuro ? '' : `${date === today ? 'Hoy' : largaFmt.format(utc(date))}: ${v} de ${total}`;
              return <i key={date} className={futuro ? 'fut' : `n${dailyLevel(v, total)}${date === today ? ' hoy' : ''}`} title={tip || undefined} />;
            })}
          </div>
        </div>
      </div>
      <p className="escala">
        Menos
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <i key={n} className={`n${n}`} />
        ))}
        Más
      </p>
    </section>
  );
}

function EditarLista({ tasks }: { tasks: DailyTask[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [nueva, setNueva] = useState('');
  const done = () => void qc.invalidateQueries({ queryKey: ['daily'] });
  const onError = (e: Error) => toast.show(e.message, 'error');
  const crear = useMutation({ mutationFn: (title: string) => api.post('/daily/tasks', { title }), onSuccess: () => (setNueva(''), done()), onError });
  const cambiar = useMutation({ mutationFn: ({ id, data }: { id: string; data: Partial<DailyTask> }) => api.patch(`/daily/tasks/${id}`, data), onSuccess: done, onError });
  const borrar = useMutation({ mutationFn: (id: string) => api.del(`/daily/tasks/${id}`), onSuccess: done, onError });

  return (
    <section className="card daily-editar" aria-label="Editar la lista de daily tasks">
      <h2 className="card-title">Tu lista</h2>
      <p className="card-subtitle">Cambia el nombre al salir del campo. Borrar quita también sus marcas.</p>
      <ul className="stack" style={{ gap: 8, marginTop: 12 }}>
        {tasks.map((t) => (
          <li key={t.id} className="daily-fila">
            <input
              className="input"
              defaultValue={t.title}
              maxLength={80}
              aria-label={`Nombre de ${t.title}`}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== t.title) cambiar.mutate({ id: t.id, data: { title: v } });
              }}
            />
            <select
              className="input"
              value={t.autoRule ?? ''}
              aria-label={`Marcado automático de ${t.title}`}
              onChange={(e) => cambiar.mutate({ id: t.id, data: { autoRule: (e.target.value || null) as AutoRule | null } })}
            >
              <option value="">Solo a mano</option>
              {AUTO_RULES.map((r) => (
                <option key={r} value={r}>
                  Auto: {AUTO_RULE_LABEL[r]}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              size="sm"
              icon
              aria-label={`Borrar ${t.title}`}
              onClick={() => {
                if (confirm(`¿Borrar «${t.title}» y todas sus marcas? No se puede deshacer.`)) borrar.mutate(t.id);
              }}
            >
              <Trash2 size={15} aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="row"
        style={{ gap: 8, marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (nueva.trim()) crear.mutate(nueva.trim());
        }}
      >
        <input className="input" placeholder="Nueva tarea diaria" value={nueva} maxLength={80} onChange={(e) => setNueva(e.target.value)} aria-label="Nueva tarea diaria" />
        <Button type="submit" loading={crear.isPending}>
          <Plus size={15} aria-hidden /> Añadir
        </Button>
      </form>
    </section>
  );
}
