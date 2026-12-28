// Organizador del día (rediseño 2026-12, DISENO §5.1): energía, ánimo e imprevisto → Antes, Después
// y Por qué así. Los bloques se mueven de 15 en 15 min (botones o flechas del teclado); si chocan, se
// dice con qué. Nada se escribe en el calendario antes de «Aceptar».

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CalendarCheck, RotateCcw, Sparkles, Undo2 } from 'lucide-react';
import { aHora, aMin, validatePlan, FIN_DIA, INICIO_DIA, type Bloque, type EventoFijo, type Plan, type TareaPendiente } from '@shared/logic/organizer';
import { weekStart } from '@shared/logic/funnel';
import { addDays } from '@shared/time';
import { api, qs } from '../../lib/api';
import { usePrefs } from '../../lib/prefs';
import { useToast } from '../../components/Toast';
import { Badge, Button, ErrorState, PriorityBadge, Segmented, Skeleton } from '../../components/ui';

interface PlanGuardado {
  date: string;
  status: 'propuesto' | 'aceptado';
  energia: number;
  animo: number;
  imprevistoMin: number;
  plan: Plan;
  generadoPor: 'ia' | 'reglas';
  aviso: string | null;
}
interface Envio {
  id: string;
  title: string;
  start: string;
  end: string;
  status: 'pendiente' | 'enviado' | 'error' | 'anulado';
  attempts: number;
  lastError: string | null;
}
interface Estado {
  date: string;
  plan: PlanGuardado | null;
  envios: Envio[];
  escrituraActiva: boolean;
  escrituraDiferida?: boolean;
}
interface OrganizerResponse extends Estado {
  sugerido: { energia: number; animo: number; deRegistro: boolean };
  eventos: EventoFijo[];
  tareas: TareaPendiente[];
  conIa: boolean;
}
interface WeekResponse {
  from: string;
  days: { date: string; status: 'propuesto' | 'aceptado' | null; bloques: Bloque[] }[];
}

const NIVELES = [1, 2, 3, 4, 5].map((n) => ({ key: String(n) as '1' | '2' | '3' | '4' | '5', label: String(n) }));
const IMPREVISTOS = [0, 30, 60, 120].map((n) => ({ key: String(n) as '0' | '30' | '60' | '120', label: n ? `${n} min` : 'Nada' }));
const largaFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const cortaFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
const utc = (d: string) => new Date(`${d}T12:00:00Z`);

export function OrganizerTab() {
  const [vista, setVista] = useState<'dia' | 'semana'>('dia');
  return (
    <div className="org">
      <div className="org-top">
        <Segmented
          label="Vista del organizador"
          value={vista}
          onChange={setVista}
          options={[
            { key: 'dia', label: 'Día' },
            { key: 'semana', label: 'Semana' },
          ]}
        />
      </div>
      {vista === 'dia' ? <Dia /> : <Semana />}
    </div>
  );
}

function Dia() {
  const prefs = usePrefs();
  const [date, setDate] = useState(prefs.today());
  const q = useQuery({ queryKey: ['organizer', date], queryFn: () => api.get<OrganizerResponse>(`/organizer${qs({ date })}`) });
  const qc = useQueryClient();
  const toast = useToast();
  const [energia, setEnergia] = useState<number | null>(null);
  const [animo, setAnimo] = useState<number | null>(null);
  const [imprevisto, setImprevisto] = useState(0);
  const [borrador, setBorrador] = useState<Plan | null>(null);

  // Al cambiar de día se vuelve a lo sugerido (último registro de ánimo) y se descarta el borrador.
  useEffect(() => {
    setEnergia(null);
    setAnimo(null);
    setBorrador(null);
  }, [date]);

  const guardar = (r: Estado) => {
    qc.setQueryData<OrganizerResponse>(['organizer', date], (prev) => (prev ? { ...prev, ...r } : prev));
    void qc.invalidateQueries({ queryKey: ['organizerWeek'] });
    void qc.invalidateQueries({ queryKey: ['daily'] });
    setBorrador(null);
  };
  const fallo = (e: Error) => toast.show(e.message, 'error');
  const e = energia ?? q.data?.plan?.energia ?? q.data?.sugerido.energia ?? 3;
  const a = animo ?? q.data?.plan?.animo ?? q.data?.sugerido.animo ?? 3;

  const proponer = useMutation({ mutationFn: () => api.post<Estado>('/organizer/propose', { date, energia: e, animo: a, imprevistoMin: imprevisto }), onSuccess: guardar, onError: fallo });
  const aceptar = useMutation({
    mutationFn: () => api.post<Estado>('/organizer/accept', { date }),
    onSuccess: (r) => {
      guardar(r);
      const fallan = r.envios.filter((x) => x.status !== 'enviado').length;
      if (fallan) toast.show(`Plan aceptado. ${fallan === 1 ? 'Un bloque no se ha' : `${fallan} bloques no se han`} enviado al calendario todavía.`, 'info');
      else toast.show('Plan aceptado y enviado al calendario', 'success');
    },
    onError: fallo,
  });
  const deshacer = useMutation({ mutationFn: () => api.post<Estado>('/organizer/undo', { date }), onSuccess: guardar, onError: fallo });
  const reintentar = useMutation({ mutationFn: () => api.post<Estado>('/organizer/retry', { date }), onSuccess: guardar, onError: fallo });
  const cambios = useMutation({
    mutationFn: (p: Plan) =>
      api.put<Estado>('/organizer/plan', { date, bloques: p.despues.filter((b) => !b.fijo).map((b) => ({ taskId: b.taskId, start: b.start, end: b.end })), aplazadas: p.aplazadas }),
    onSuccess: (r) => {
      guardar(r);
      toast.show('Cambios guardados', 'success');
    },
    onError: fallo,
  });

  const guardado = q.data?.plan ?? null;
  const plan = borrador ?? guardado?.plan ?? null;
  const entrada = useMemo(
    () =>
      q.data && guardado
        ? { date, energia: guardado.energia, animo: guardado.animo, imprevistoMin: guardado.imprevistoMin, inicio: INICIO_DIA, fin: FIN_DIA, eventos: q.data.eventos, tareas: q.data.tareas }
        : null,
    [q.data, guardado, date],
  );
  const errores = borrador && entrada ? validatePlan(entrada, borrador) : [];
  const aceptado = guardado?.status === 'aceptado';

  const mover = (id: string, delta: number) => {
    if (!plan || aceptado) return;
    const p = structuredClone(plan);
    const b = p.despues.find((x) => x.id === id);
    if (!b || b.fijo) return;
    const s = aMin(b.start) + delta;
    const f = aMin(b.end) + delta;
    if (s < 0 || f > 24 * 60) return;
    b.start = aHora(s);
    b.end = aHora(f);
    p.despues.sort((x, y) => aMin(x.start) - aMin(y.start));
    setBorrador(p);
  };

  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;

  return (
    <>
      <section className="card org-entrada" aria-label="Cómo estás hoy">
        <div className="card-head">
          <div className="grow">
            <h2 className="card-title">Organizar el día</h2>
            <p className="card-subtitle">
              <input type="date" className="org-fecha" value={date} onChange={(ev) => ev.target.value && setDate(ev.target.value)} aria-label="Día que se organiza" /> · {largaFmt.format(utc(date))}
            </p>
          </div>
        </div>
        <div className="org-controles">
          <div>
            <span className="org-etq">Energía</span>
            <Segmented label="Energía de 1 a 5" value={String(e) as '1'} onChange={(k) => setEnergia(Number(k))} options={NIVELES} />
          </div>
          <div>
            <span className="org-etq">Ánimo</span>
            <Segmented label="Ánimo de 1 a 5" value={String(a) as '1'} onChange={(k) => setAnimo(Number(k))} options={NIVELES} />
          </div>
          <div>
            <span className="org-etq">Reservar para imprevistos</span>
            <Segmented label="Tiempo para imprevistos" value={String(imprevisto) as '0'} onChange={(k) => setImprevisto(Number(k))} options={IMPREVISTOS} />
          </div>
        </div>
        {q.data && !q.data.sugerido.deRegistro && energia === null && <p className="muted small">Sin registro de ánimo hoy: parto de 3 y 3. Ajústalo si no es así.</p>}
        <div className="org-acciones">
          <Button variant="primary" onClick={() => proponer.mutate()} loading={proponer.isPending} disabled={aceptado || !q.data}>
            <Sparkles size={16} aria-hidden /> {guardado ? 'Proponer de nuevo' : 'Proponer plan'}
          </Button>
          {q.data && <span className="muted small">{q.data.tareas.length} tareas abiertas · {q.data.eventos.length} eventos fijos · {q.data.conIa ? 'con IA y reglas' : 'solo reglas (sin IA)'}</span>}
        </div>
      </section>

      {q.isLoading && <Skeleton height={220} />}

      {q.data && !plan && (
        <section className="card">
          <p className="muted">Sin plan para este día. Indica cómo estás y pulsa «Proponer plan». Nada se escribirá en tu calendario sin que pulses «Aceptar».</p>
        </section>
      )}

      {plan && guardado && (
        <>
          {guardado.aviso && (
            <p className="org-aviso" role="status">
              {guardado.aviso}
            </p>
          )}
          <div className="org-cols">
            <section className="card" aria-labelledby="org-antes">
              <h2 className="card-title" id="org-antes">
                Antes
              </h2>
              <p className="card-subtitle">Tu calendario tal como está.</p>
              <Linea bloques={plan.antes} vacio="Sin eventos en el calendario." />
            </section>
            <section className="card" aria-labelledby="org-despues">
              <div className="card-head">
                <div className="grow">
                  <h2 className="card-title" id="org-despues">
                    Después
                  </h2>
                  <p className="card-subtitle">{aceptado ? 'Aceptado.' : 'Mueve un bloque con las flechas (15 min) o con el teclado.'}</p>
                </div>
                <Badge tone={guardado.generadoPor === 'ia' ? 'violet' : 'blue'}>{guardado.generadoPor === 'ia' ? 'IA + reglas' : 'Reglas'}</Badge>
              </div>
              <Linea bloques={plan.despues} tareas={q.data?.tareas ?? []} onMover={aceptado ? undefined : mover} vacio="Nada que hacer: día libre." />
            </section>
          </div>

          {errores.length > 0 && (
            <ul className="org-errores" role="alert">
              {errores.map((er) => (
                <li key={er}>{er}</li>
              ))}
            </ul>
          )}

          <div className="org-cols">
            <section className="card" aria-labelledby="org-porque">
              <h2 className="card-title" id="org-porque">
                Por qué así
              </h2>
              <ul className="org-porque">
                {plan.porQue.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </section>
            <section className="card" aria-labelledby="org-aplazadas">
              <h2 className="card-title" id="org-aplazadas">
                Aplazadas
              </h2>
              {plan.aplazadas.length ? (
                <ul className="org-lista">
                  {plan.aplazadas.map((id) => {
                    const t = q.data?.tareas.find((x) => x.id === id);
                    return (
                      <li key={id}>
                        {t ? <PriorityBadge priority={t.prioridad} /> : null} {t?.title ?? 'Tarea'}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted">Nada aplazado: todo cabe hoy.</p>
              )}
            </section>
          </div>

          <div className="org-acciones">
            {borrador && !aceptado && (
              <>
                <Button variant="primary" onClick={() => cambios.mutate(borrador)} disabled={errores.length > 0} loading={cambios.isPending}>
                  Guardar cambios
                </Button>
                <Button onClick={() => setBorrador(null)}>Descartar cambios</Button>
              </>
            )}
            {!borrador && !aceptado && (
              <Button variant="primary" onClick={() => aceptar.mutate()} loading={aceptar.isPending}>
                <CalendarCheck size={16} aria-hidden /> Aceptar
              </Button>
            )}
            {aceptado && (
              <>
                <Button onClick={() => deshacer.mutate()} loading={deshacer.isPending}>
                  <Undo2 size={16} aria-hidden /> Deshacer
                </Button>
                {q.data?.envios.some((x) => x.status !== 'enviado') && (
                  <Button onClick={() => reintentar.mutate()} loading={reintentar.isPending}>
                    <RotateCcw size={16} aria-hidden /> Reintentar envío
                  </Button>
                )}
              </>
            )}
          </div>
          {aceptado && q.data && <Envios envios={q.data.envios} activa={q.data.escrituraActiva} diferida={!!q.data.escrituraDiferida} />}
        </>
      )}
    </>
  );
}

function Linea({ bloques, tareas = [], onMover, vacio }: { bloques: Bloque[]; tareas?: TareaPendiente[]; onMover?: (id: string, delta: number) => void; vacio: string }) {
  if (!bloques.length) return <p className="muted">{vacio}</p>;
  const tecla = (id: string) => (ev: KeyboardEvent) => {
    if (!onMover) return;
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      onMover(id, ev.key === 'ArrowUp' ? -15 : 15);
    }
  };
  return (
    <ol className="org-linea">
      {bloques.map((b) => {
        const t = tareas.find((x) => x.id === b.taskId);
        return (
          <li
            key={b.id}
            className={`org-bloque ${b.fijo ? 'fijo' : 'tarea'}`}
            tabIndex={!b.fijo && onMover ? 0 : undefined}
            onKeyDown={!b.fijo ? tecla(b.id) : undefined}
            aria-label={`${b.start} a ${b.end}, ${b.title}${b.fijo ? ', fijo' : ''}`}
          >
            <span className="org-hora">
              {b.start}–{b.end}
            </span>
            <span className="org-tit">
              {b.title}
              {b.fijo ? <small>fijo</small> : t?.exigente ? <small>exigente</small> : null}
            </span>
            {!b.fijo && onMover && (
              <span className="org-mover">
                <Button size="sm" icon aria-label={`Adelantar «${b.title}» 15 min`} onClick={() => onMover(b.id, -15)}>
                  <ArrowUp size={14} aria-hidden />
                </Button>
                <Button size="sm" icon aria-label={`Retrasar «${b.title}» 15 min`} onClick={() => onMover(b.id, 15)}>
                  <ArrowDown size={14} aria-hidden />
                </Button>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Envios({ envios, activa, diferida }: { envios: Envio[]; activa: boolean; diferida: boolean }) {
  const enviados = envios.filter((x) => x.status === 'enviado').length;
  return (
    <section className="card" aria-label="Envío al calendario">
      <p>
        <strong>
          {enviados === envios.length ? 'Enviado al calendario.' : `Aceptado, sin enviar: ${envios.length - enviados} de ${envios.length} bloques pendientes.`}
        </strong>{' '}
        {diferida && enviados < envios.length && <span className="muted">Claude lo pasará a Google Calendar en su próxima vuelta (cada hora, de 7 a 23 h).</span>}
        {!activa && <span className="muted">La escritura en Google Calendar aún no está configurada; el plan queda guardado aquí y se enviará al reintentar cuando lo esté.</span>}
      </p>
      {envios.some((x) => x.lastError) && <p className="muted small">Último error: {envios.find((x) => x.lastError)?.lastError}</p>}
    </section>
  );
}

function Semana() {
  const prefs = usePrefs();
  const [from, setFrom] = useState(weekStart(prefs.today()));
  const q = useQuery({ queryKey: ['organizerWeek', from], queryFn: () => api.get<WeekResponse>(`/organizer/week${qs({ from })}`) });
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <section className="card">
      <div className="card-head">
        <div className="grow">
          <h2 className="card-title">Semana</h2>
          <p className="card-subtitle">El plan de cada día (o tu calendario si aún no hay plan).</p>
        </div>
        <Button size="sm" onClick={() => setFrom(addDays(from, -7))}>
          Anterior
        </Button>
        <Button size="sm" onClick={() => setFrom(weekStart(prefs.today()))}>
          Esta
        </Button>
        <Button size="sm" onClick={() => setFrom(addDays(from, 7))}>
          Siguiente
        </Button>
      </div>
      {q.isLoading && <Skeleton height={200} />}
      {q.data && (
        <div className="scrollx">
          <div className="org-semana">
            {q.data.days.map((d) => (
              <div key={d.date} className="org-dia">
                <h3>
                  {cortaFmt.format(utc(d.date))}
                  {d.status && <small className={d.status}>{d.status === 'aceptado' ? 'aceptado' : 'propuesto'}</small>}
                </h3>
                {d.bloques.length ? (
                  <ol>
                    {d.bloques.map((b) => (
                      <li key={b.id} className={b.fijo ? 'fijo' : 'tarea'}>
                        <span>{b.start}</span> {b.title}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="muted small">Libre</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
