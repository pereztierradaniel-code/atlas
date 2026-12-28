// Cabecera del Inicio del rediseño 2026-12 (DISENO §1 y §4): 4 KPI y el embudo «Del plan a lo hecho».
// Solo lee datos que ya existen; no cambia nada.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { addDays } from '@shared/time';
import { funnel, weekStart, type Funnel } from '@shared/logic/funnel';
import { useList } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { Skeleton } from '../../components/ui';

/** Cifra que rueda dígito a dígito (1100 ms, 70 ms por dígito). */
export function RollingNumber({ value }: { value: string }) {
  let i = 0;
  return (
    <span className="roll" aria-label={value}>
      {[...value].map((ch, k) =>
        /\d/.test(ch) ? (
          <span key={k} className="dig" aria-hidden style={{ ['--n' as string]: ch, ['--i' as string]: i++ }}>
            <span>0123456789</span>
          </span>
        ) : (
          <span key={k} aria-hidden>
            {ch === ' ' ? ' ' : ch}
          </span>
        ),
      )}
    </span>
  );
}

export function Kpi({ label, value, sub, delta, tone, loading }: { label: string; value: string; sub: string; delta?: string; tone: number; loading?: boolean }) {
  return (
    <div className={`kpi t${tone}`}>
      <h3>{label}</h3>
      <div className="kpi-v">
        {loading ? <Skeleton height={30} width={90} /> : <RollingNumber value={value} />}
        {delta && <em className={`delta${delta.startsWith('−') || delta.startsWith('-') ? ' baja' : ''}`}>{delta}</em>}
      </div>
      <p className="kpi-s">{sub}</p>
    </div>
  );
}

const fmtMin = (m: number) => `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}`;

export function KpiRow() {
  const prefs = usePrefs();
  const today = prefs.today();
  const monday = weekStart(today);
  const tasksHoy = useList('tasks', { from: today, to: today });
  const tasksSemana = useList('tasks', { from: monday, to: today });
  const sleep = useList('sleep', { from: addDays(today, -7), to: today });
  const sessions = useList('sessions', { from: monday, to: today });

  const hoy = (tasksHoy.data ?? []).filter((t) => t.status !== 'cancelada');
  const hechasHoy = hoy.filter((t) => t.status === 'completada').length;
  const semana = (tasksSemana.data ?? []).filter((t) => t.status !== 'cancelada');
  const hechasSemana = semana.filter((t) => t.status === 'completada').length;
  const ultima = [...(sleep.data ?? [])].sort((a, b) => b.date.localeCompare(a.date))[0];
  const durSueno = ultima ? (Date.parse(ultima.wakeTime) - Date.parse(ultima.bedTime)) / 60000 : null;
  const entrenos = (sessions.data ?? []).length;

  return (
    <div className="kpis">
      <Kpi tone={0} label="Tareas de hoy" loading={tasksHoy.isLoading} value={`${hechasHoy}/${hoy.length}`} sub={hoy.length ? `${Math.round((hechasHoy / hoy.length) * 100)} % hecho` : 'Sin tareas para hoy'} />
      <Kpi tone={1} label="Hechas esta semana" loading={tasksSemana.isLoading} value={String(hechasSemana)} sub={`de ${semana.length} con fecha de lunes a hoy`} />
      <Kpi
        tone={2}
        label="Sueño"
        loading={sleep.isLoading}
        value={durSueno != null ? fmtMin(durSueno) : '—'}
        sub={ultima ? `acostado a las ${prefs.time(ultima.bedTime)}` : 'Sin registro reciente'}
      />
      <Kpi tone={3} label="Entrenos" loading={sessions.isLoading} value={String(entrenos)} sub="esta semana" />
    </div>
  );
}

const PASOS: { key: keyof Funnel; t: string }[] = [
  { key: 'planeadas', t: 'Planeadas' },
  { key: 'empezadas', t: 'Empezadas' },
  { key: 'hechas', t: 'Hechas' },
  { key: 'aTiempo', t: 'A tiempo' },
];

export function PlanFunnel() {
  const prefs = usePrefs();
  const today = prefs.today();
  const monday = weekStart(today);
  const prevMonday = addDays(monday, -7);
  const tasks = useList('tasks', { from: prevMonday, to: today });
  const projects = useList('projects');
  const [area, setArea] = useState<string | null | undefined>(undefined); // undefined = toda la semana
  const [anterior, setAnterior] = useState(false);

  const all = tasks.data ?? [];
  const areas = useMemo(() => {
    const list: { id: string | null | undefined; t: string }[] = [{ id: undefined, t: 'Toda la semana' }];
    for (const p of projects.data ?? []) if (!p.archived) list.push({ id: p.id, t: p.name });
    if (all.some((t) => !t.projectId)) list.push({ id: null, t: 'Sin proyecto' });
    return list;
  }, [projects.data, all]);

  const actual = funnel(all, today, area);
  const previa = funnel(all, addDays(monday, -1), area);
  const max = Math.max(actual.planeadas, anterior ? previa.planeadas : 0, 1);
  const nombre = areas.find((a) => a.id === area)?.t ?? 'Toda la semana';

  return (
    <div className="dos-lista">
      <section className="lista" aria-label="Áreas">
        <h2 className="rot">Por área</h2>
        {areas.map((a) => {
          const f = funnel(all, today, a.id);
          const pct = f.planeadas ? Math.round((f.hechas / f.planeadas) * 100) : 0;
          return (
            <button key={String(a.id)} type="button" aria-pressed={area === a.id} onClick={() => setArea(a.id)}>
              <span>
                <b>{a.t}</b>
                <em>{pct} %</em>
              </span>
              <small>{f.planeadas} tareas esta semana</small>
            </button>
          );
        })}
      </section>
      <section className="card">
        <div className="card-head spread">
          <div>
            <h2 className="card-title">Del plan a lo hecho</h2>
            <p className="card-subtitle">
              {nombre}, de lunes a hoy
            </p>
          </div>
          <Link to="/organizacion/proyectos" className="btn" data-variant="ghost" data-size="sm">
            Ver tareas
          </Link>
        </div>
        {tasks.isLoading ? (
          <Skeleton height={200} />
        ) : actual.planeadas === 0 ? (
          <p className="muted small">Sin tareas con fecha esta semana en {nombre.toLowerCase()}.</p>
        ) : (
          <>
            <div className="embudo">
              {PASOS.map((p, i) => {
                const v = actual[p.key];
                const prev = actual[PASOS[Math.max(0, i - 1)]!.key];
                return (
                  <div key={p.key} className="paso">
                    {i > 0 && (
                      <span className="paso-pct" aria-hidden>
                        {prev ? Math.round((v / prev) * 100) : 0} %
                      </span>
                    )}
                    <span className="paso-t">
                      {i + 1} · {p.t}
                    </span>
                    <b className="num">{v}</b>
                    <small>{i === 0 ? 'con fecha de lunes a hoy' : `${Math.round((v / actual.planeadas) * 100)} % del plan`}</small>
                    <span className="tubo" role="img" aria-label={`${p.t}: ${v} tareas${anterior ? `; semana anterior ${previa[p.key]}` : ''}`}>
                      <i className="fill" style={{ ['--h' as string]: `${(v / max) * 100}%`, ['--i' as string]: i }} />
                      {anterior && <i className="prev" style={{ ['--h' as string]: `${(previa[p.key] / max) * 100}%` }} />}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="pie">
              <span>
                Total <b>{Math.round((actual.aTiempo / actual.planeadas) * 100)} %</b> a tiempo
              </span>
              <span className="leyenda-prev">{anterior ? 'La línea blanca marca la semana anterior' : ''}</span>
              <label className="sw">
                <input type="checkbox" checked={anterior} onChange={(e) => setAnterior(e.target.checked)} />
                <i />
                Semana anterior
              </label>
            </p>
          </>
        )}
      </section>
    </div>
  );
}
