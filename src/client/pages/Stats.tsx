// Estadisticas: cuatro graficos de la especificacion original mas el peso corporal (anadido a peticion de Dani, 2026-11-25).

import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { addDays, dateRangeList, diffDays } from '@shared/time';
import { goalFor, MIN_KCAL_DIA, totalesDiaCompleto } from '@shared/logic/nutrition';
import { exerciseHistory } from '@shared/logic/gym';
import { balanceSummary, lastNMonths, monthlySeries } from '@shared/logic/finance';
import { progressHistory } from '@shared/logic/projects';
import { adjustedGoal, estimateMaintenance, targetKcal, weeklyTrend } from '@shared/logic/weight';
import { useList, useResourceMutations } from '../lib/data';
import { usePrefs } from '../lib/prefs';
import { Scale } from 'lucide-react';
import { Button, Card, Segmented } from '../components/ui';
import { useToast } from '../components/Toast';
import { axisProps, ChartCard, endLabel, makeTooltip, SERIES } from '../components/Chart';

export function StatsPage() {
  return (
    <div className="grid">
      <NutritionChart />
      <GymChart />
      <FinanceChart />
      <ProjectsChart />
      <WeightChart />
    </div>
  );
}

const grid = <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="0" vertical={false} />;

// ---------- 1. Cumplimiento nutricional ----------

function NutritionChart() {
  const prefs = usePrefs();
  const [days, setDays] = useState<'14' | '30'>('14');
  const to = prefs.today();
  const from = addDays(to, -(Number(days) - 1));
  const foods = useList('foods');
  const meals = useList('meals', { from, to });
  const goals = useList('nutritionGoals');

  const { data, hasGoal } = useMemo(() => {
    if (!foods.data || !meals.data || !goals.data) return { data: [], hasGoal: false };
    const map = new Map(foods.data.map((f) => [f.id, f]));
    let anyGoal = false;
    const rows = dateRangeList(from, to).map((d) => {
      const totals = totalesDiaCompleto(meals.data!, map, d);
      const g = goalFor(goals.data!, d);
      const pct = (v: number, goal: number | null | undefined) => (totals && goal ? Math.round((v / goal) * 100) : null);
      if (g && totals) anyGoal = true;
      return { date: d, kcal: pct(totals?.kcal ?? 0, g?.kcal), protein: pct(totals?.protein ?? 0, g?.protein), carbs: pct(totals?.carbs ?? 0, g?.carbs), fat: pct(totals?.fat ?? 0, g?.fat) };
    });
    return { data: rows, hasGoal: anyGoal };
  }, [foods.data, meals.data, goals.data, from, to]);

  const series = [
    { key: 'kcal', label: 'Calorías', color: SERIES[0] },
    { key: 'protein', label: 'Proteínas', color: SERIES[1] },
    { key: 'carbs', label: 'Carbohidratos', color: SERIES[2] },
    { key: 'fat', label: 'Grasas', color: SERIES[3] },
  ];
  const loading = foods.isLoading || meals.isLoading || goals.isLoading;
  const empty = loading ? null : !hasGoal ? { title: 'Sin datos suficientes', text: 'Necesitas objetivos nutricionales y comidas registradas para ver el cumplimiento.' } : null;

  return (
    <ChartCard
      className="col-6"
      title="Cumplimiento nutricional"
      subtitle={`Consumo diario como % del objetivo · solo días con ${MIN_KCAL_DIA} kcal o más`}
      controls={<Segmented label="Periodo" value={days} onChange={setDays} options={[{ key: '14', label: '14 días' }, { key: '30', label: '30 días' }]} />}
      legend={[...series.map((s) => ({ label: s.label, color: s.color })), { label: 'Objetivo', color: 'var(--text-3)', dashed: true }]}
      empty={empty}
      table={{ caption: 'Cumplimiento nutricional por día (%)', head: ['Fecha', ...series.map((s) => s.label)], rows: data.map((r) => [r.date, r.kcal ?? '—', r.protein ?? '—', r.carbs ?? '—', r.fat ?? '—']) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
          {grid}
          <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => prefs.dateShort(d)} minTickGap={24} />
          <YAxis {...axisProps} unit="%" width={52} domain={[0, (max: number) => Math.max(120, Math.ceil(max / 20) * 20)]} />
          <ReferenceLine y={100} stroke="var(--text-3)" strokeDasharray="4 3" />
          <Tooltip content={makeTooltip((v) => `${v} %`, (l) => prefs.dateLong(l))} cursor={{ stroke: 'var(--border-strong)' }} />
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

// ---------- 2. Progreso del gimnasio ----------

function GymChart() {
  const prefs = usePrefs();
  const exercises = useList('exercises');
  const sessions = useList('sessions', { limit: 500 });
  const sets = useList('sets');
  const [exerciseId, setExerciseId] = useState<string>('');
  const [metric, setMetric] = useState<'topWeight' | 'maxReps' | 'volume'>('topWeight');

  const withData = useMemo(() => {
    if (!exercises.data || !sets.data) return [];
    const ids = new Set(sets.data.filter((s) => s.completed).map((s) => s.exerciseId));
    return exercises.data.filter((e) => ids.has(e.id));
  }, [exercises.data, sets.data]);
  const selected = exerciseId || withData[0]?.id || '';
  const points = useMemo(() => (sessions.data && sets.data && selected ? exerciseHistory(sessions.data, sets.data, selected) : []), [sessions.data, sets.data, selected]);
  const meta = { topWeight: { label: 'Peso máximo', unit: 'kg' }, maxReps: { label: 'Repeticiones máximas', unit: 'reps' }, volume: { label: 'Volumen (series × reps × kg)', unit: 'kg' } }[metric];
  // En la vista de peso se dibuja además el progreso real, que también está en kg.
  const real = metric === 'topWeight';
  const loading = exercises.isLoading || sessions.isLoading || sets.isLoading;
  const empty = loading ? null : points.length < 2 ? { title: 'Sin historial suficiente', text: 'Se necesitan al menos dos sesiones registradas del ejercicio.' } : null;
  const name = withData.find((e) => e.id === selected)?.name ?? '';

  return (
    <ChartCard
      className="col-6"
      title="Progreso del gimnasio"
      subtitle={`${real ? 'Peso máximo y progreso real (peso + repeticiones)' : meta.label} por sesión registrada${name ? ` · ${name}` : ''}`}
      controls={
        <>
          <label className="sr-only" htmlFor="gym-ex">
            Ejercicio
          </label>
          <select id="gym-ex" className="select" style={{ minHeight: 32, width: 190 }} value={selected} onChange={(e) => setExerciseId(e.target.value)}>
            {withData.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          <Segmented label="Métrica" value={metric} onChange={setMetric} options={[{ key: 'topWeight', label: 'Peso' }, { key: 'maxReps', label: 'Reps' }, { key: 'volume', label: 'Volumen' }]} />
        </>
      }
      legend={real ? [{ label: meta.label, color: SERIES[0] }, { label: 'Progreso real', color: SERIES[1], dashed: true }] : undefined}
      empty={empty}
      table={{
        caption: `${meta.label} de ${name}`,
        head: ['Fecha', meta.label, ...(real ? ['Progreso real'] : [])],
        rows: points.map((p) => [p.date, p[metric], ...(real ? [p.strength === null ? '—' : Math.round(p.strength * 10) / 10] : [])]),
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 40, bottom: 0, left: -8 }}>
          {grid}
          <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => prefs.dateShort(d)} minTickGap={24} />
          <YAxis {...axisProps} width={52} domain={['auto', 'auto']} unit={metric === 'maxReps' ? '' : ' kg'} />
          <Tooltip content={makeTooltip((v) => `${prefs.number(v, 1)} ${meta.unit}`, (l) => prefs.dateLong(l))} cursor={{ stroke: 'var(--border-strong)' }} />
          <Line
            type="monotone"
            dataKey={metric}
            name={meta.label}
            stroke={SERIES[0]}
            strokeWidth={2}
            dot={{ r: 4, fill: SERIES[0], stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 6, stroke: 'var(--surface)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
          {real && (
            <Line type="monotone" dataKey="strength" name="Progreso real" stroke={SERIES[1]} strokeWidth={2} strokeDasharray="4 3" connectNulls dot={{ r: 3 }} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
          )}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

// ---------- 3. Finanzas ----------

function FinanceChart() {
  const prefs = usePrefs();
  const [view, setView] = useState<'flujo' | 'saldo'>('flujo');
  const [months, setMonths] = useState<'6' | '12'>('6');
  const monthList = lastNMonths(prefs.today(), Number(months));
  const txs = useList('transactions', { from: `${monthList[0]}-01` });
  const accounts = useList('accounts');
  const data = useMemo(() => {
    if (!txs.data || !accounts.data) return [];
    const { counted } = balanceSummary(accounts.data, prefs.settings.currency);
    return monthlySeries(txs.data, counted, monthList);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txs.data, accounts.data, months, prefs.settings.currency]);
  const monthLabel = (m: string) => new Intl.DateTimeFormat(prefs.settings.locale, { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${m}-15T12:00:00Z`));
  const hasFlow = data.some((d) => d.income || d.expense);
  const loading = txs.isLoading || accounts.isLoading;
  const empty = loading ? null : !hasFlow ? { title: 'Sin movimientos', text: 'Registra o importa movimientos para ver la evolución financiera.' } : null;
  const money = (v: number) => prefs.money(v);

  return (
    <ChartCard
      className="col-6"
      title="Finanzas"
      subtitle={view === 'flujo' ? 'Ingresos y gastos externos por mes (sin transferencias internas)' : 'Saldo al cierre de cada mes, reconstruido desde los movimientos'}
      controls={
        <>
          <Segmented label="Vista" value={view} onChange={setView} options={[{ key: 'flujo', label: 'Ingresos y gastos' }, { key: 'saldo', label: 'Saldo' }]} />
          <Segmented label="Periodo" value={months} onChange={setMonths} options={[{ key: '6', label: '6 m' }, { key: '12', label: '12 m' }]} />
        </>
      }
      legend={view === 'flujo' ? [{ label: 'Ingresos', color: SERIES[0], shape: 'bar' }, { label: 'Gastos', color: SERIES[3], shape: 'bar' }] : undefined}
      empty={empty}
      table={{ caption: 'Evolución financiera mensual', head: ['Mes', 'Ingresos', 'Gastos', 'Saldo'], rows: data.map((d) => [d.month, money(d.income), money(d.expense), d.balance === null ? '—' : money(d.balance)]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        {view === 'flujo' ? (
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="28%">
            {grid}
            <XAxis dataKey="month" {...axisProps} tickFormatter={monthLabel} />
            <YAxis {...axisProps} width={64} tickFormatter={(v: number) => prefs.money(v, { compact: true })} />
            <Tooltip content={makeTooltip(money, monthLabel)} cursor={{ fill: 'rgb(255 255 255 / 0.03)' }} />
            <Bar dataKey="income" name="Ingresos" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
            <Bar dataKey="expense" name="Gastos" fill={SERIES[3]} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          </BarChart>
        ) : (
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            {grid}
            <XAxis dataKey="month" {...axisProps} tickFormatter={monthLabel} />
            <YAxis {...axisProps} width={64} domain={['auto', 'auto']} tickFormatter={(v: number) => prefs.money(v, { compact: true })} />
            <Tooltip content={makeTooltip(money, monthLabel)} cursor={{ stroke: 'var(--border-strong)' }} />
            <Line type="monotone" dataKey="balance" name="Saldo" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4, fill: SERIES[0], stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        )}
      </ResponsiveContainer>
    </ChartCard>
  );
}

// ---------- 4. Proyectos ----------

function ProjectsChart() {
  const prefs = usePrefs();
  const [range, setRange] = useState<'30' | '90'>('90');
  const projects = useList('projects');
  const tasks = useList('tasks');
  const { data, active } = useMemo(() => {
    if (!projects.data || !tasks.data) return { data: [], active: [] };
    const live = projects.data.filter((p) => !p.archived).slice(0, 4);
    const to = prefs.today();
    const from = addDays(to, -(Number(range) - 1));
    const step = Number(range) > 45 ? 7 : 2;
    const dates = dateRangeList(from, to).filter((d) => diffDays(to, d) % step === 0);
    const series = live.map((p) => progressHistory(tasks.data!.filter((t) => t.projectId === p.id), dates, prefs.dateOf));
    return {
      data: dates.map((d, i) => Object.fromEntries([['date', d], ...live.map((p, j) => [p.id, series[j]![i] === null ? null : Math.round(series[j]![i]!)])])),
      active: live,
    };
  }, [projects.data, tasks.data, range, prefs]);
  const hasData = active.length > 0 && data.some((row) => active.some((p) => row[p.id] !== null && row[p.id] !== undefined));
  const loading = projects.isLoading || tasks.isLoading;
  const empty = loading ? null : !hasData ? { title: 'Sin historial de proyectos', text: 'Crea proyectos con tareas para ver su progreso a lo largo del tiempo.' } : null;
  const lastIndex = data.length - 1;

  return (
    <ChartCard
      className="col-6"
      title="Proyectos"
      subtitle="Progreso ponderado de cada proyecto a lo largo del tiempo"
      controls={<Segmented label="Periodo" value={range} onChange={setRange} options={[{ key: '30', label: '30 días' }, { key: '90', label: '90 días' }]} />}
      legend={active.map((p, i) => ({ label: p.name, color: SERIES[i]! }))}
      empty={empty}
      table={{ caption: 'Progreso de proyectos (%)', head: ['Fecha', ...active.map((p) => p.name)], rows: data.map((r) => [String(r.date), ...active.map((p) => (r[p.id] ?? '—') as string | number)]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 64, bottom: 0, left: -8 }}>
          {grid}
          <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => prefs.dateShort(d)} minTickGap={24} />
          <YAxis {...axisProps} unit="%" width={52} domain={[0, 100]} />
          <Tooltip content={makeTooltip((v) => `${v} %`, (l) => prefs.dateLong(l))} cursor={{ stroke: 'var(--border-strong)' }} />
          {active.map((p, i) => (
            <Line
              key={p.id}
              type="stepAfter"
              dataKey={p.id}
              name={p.name}
              stroke={SERIES[i]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }}
              label={endLabel(`${data[lastIndex]?.[p.id] ?? ''}%`, lastIndex)}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

// ---------- 5. Peso corporal y calorías ----------

const RATES = [
  { key: '-0.5', label: 'Bajar 0,5 kg/sem', v: -0.5 },
  { key: '-0.25', label: 'Bajar 0,25 kg/sem', v: -0.25 },
  { key: '0', label: 'Mantener', v: 0 },
  { key: '0.25', label: 'Subir 0,25 kg/sem', v: 0.25 },
  { key: '0.5', label: 'Subir 0,5 kg/sem', v: 0.5 },
] as const;
type RateKey = (typeof RATES)[number]['key'];

function loadRate(): RateKey {
  try {
    const v = localStorage.getItem('stats.weightRate');
    if (RATES.some((r) => r.key === v)) return v as RateKey;
  } catch {
    /* sin almacenamiento: se usa el valor por defecto */
  }
  return '0';
}

function WeightChart() {
  const prefs = usePrefs();
  const toast = useToast();
  const [days, setDays] = useState<'30' | '90'>('30');
  const [rateKey, setRateKey] = useState<RateKey>(loadRate);
  const to = prefs.today();
  const WINDOW = 28;
  const from = addDays(to, -(Number(days) - 1));
  const weights = useList('bodyWeights', { from: addDays(to, -Math.max(Number(days), WINDOW) + 1), to });
  const foods = useList('foods');
  const meals = useList('meals', { from: addDays(to, -WINDOW), to: addDays(to, -1) });
  const goals = useList('nutritionGoals');
  const { create, update } = useResourceMutations('nutritionGoals');

  const chart = useMemo(() => {
    const list = (weights.data ?? []).filter((w) => w.date >= from).sort((a, b) => a.date.localeCompare(b.date));
    return list.map((w, i) => {
      const win = list.slice(Math.max(0, i - 6), i + 1).filter((x) => diffDays(w.date, x.date) <= 6);
      const avg = win.reduce((a, x) => a + x.kg, 0) / win.length;
      return { date: w.date, kg: w.kg, media: Math.round(avg * 10) / 10 };
    });
  }, [weights.data, from]);

  const info = useMemo(() => {
    // Solo pesos recientes: si el ultimo es muy antiguo, no se mezcla con las comidas de las ultimas semanas.
    const recent = (weights.data ?? []).filter((w) => w.date > addDays(to, -WINDOW) && w.date <= to);
    const newest = recent.reduce((m, w) => (w.date > m ? w.date : m), '');
    const trend = newest && diffDays(to, newest) <= 10 ? weeklyTrend(recent.map((w) => ({ date: w.date, kg: w.kg })), WINDOW) : null;
    // Ingesta media de los dias completos (sin hoy) dentro de la ventana de la tendencia.
    const map = new Map((foods.data ?? []).map((f) => [f.id, f]));
    let sum = 0;
    let logged = 0;
    if (trend) {
      for (const d of dateRangeList(addDays(to, -WINDOW), addDays(to, -1))) {
        const totals = totalesDiaCompleto(meals.data ?? [], map, d);
        if (totals) {
          sum += totals.kcal;
          logged++;
        }
      }
    }
    const avgIntake = logged ? sum / logged : null;
    const maintenance = trend && avgIntake !== null && logged >= 5 ? estimateMaintenance(avgIntake, trend.kgPerWeek) : null;
    return { trend, avgIntake, logged, maintenance };
  }, [weights.data, foods.data, meals.data, to]);

  const rate = RATES.find((r) => r.key === rateKey)!;
  // Solo se ofrece una recomendacion razonable: con pocos datos el ruido del agua puede dar cifras absurdas.
  const rawSuggested = info.maintenance !== null ? targetKcal(info.maintenance, rate.v) : null;
  const suggested = rawSuggested !== null && rawSuggested >= 1200 && rawSuggested <= 5000 ? rawSuggested : null;
  const current = goalFor(goals.data ?? [], to);
  const last = chart[chart.length - 1];
  const loading = weights.isLoading || foods.isLoading || meals.isLoading || goals.isLoading;
  const empty = loading ? null : chart.length < 1 ? { title: 'Aún no hay pesos', text: 'Apunta tu peso desde Salud → Nutrición con el botón «Apuntar peso».' } : null;
  const fmt = (n: number, d = 1) => prefs.number(n, d);
  const signed = (n: number, d = 2) => `${n > 0 ? '+' : ''}${fmt(n, d)}`;

  const choose = (k: RateKey) => {
    setRateKey(k);
    try {
      localStorage.setItem('stats.weightRate', k);
    } catch {
      /* no pasa nada si no se puede guardar */
    }
  };
  const apply = async () => {
    if (suggested === null) return;
    const g = adjustedGoal(suggested, { protein: current?.protein ?? null, fat: current?.fat ?? null });
    try {
      // Si ya hay un objetivo de hoy, se actualiza en vez de duplicarlo (no hay unicidad por fecha).
      const deHoy = (goals.data ?? []).find((x) => x.validFrom === to);
      if (deHoy) await update.mutateAsync({ id: deHoy.id, data: g });
      else await create.mutateAsync({ validFrom: to, ...g });
      toast.show(`Objetivo actualizado: ${prefs.number(g.kcal)} kcal desde hoy`, 'success');
    } catch (e) {
      toast.show((e as Error).message, 'error');
    }
  };

  return (
    <>
    <ChartCard
      className="col-8"
      title="Peso corporal y calorías"
      subtitle="Evolución de tu peso, ritmo semanal y calorías necesarias para tu objetivo"
      controls={<Segmented label="Periodo" value={days} onChange={setDays} options={[{ key: '30', label: '30 días' }, { key: '90', label: '90 días' }]} />}
      legend={[{ label: 'Peso', color: SERIES[0] }, { label: 'Media 7 días', color: SERIES[1], dashed: true }]}
      empty={empty}
      table={{ caption: 'Peso corporal por día (kg)', head: ['Fecha', 'Peso', 'Media 7 días'], rows: chart.map((r) => [r.date, r.kg, r.media]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chart} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
          {grid}
          <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => prefs.dateShort(d)} minTickGap={24} />
          <YAxis {...axisProps} unit=" kg" width={64} domain={['dataMin - 1', 'dataMax + 1']} />
          <Tooltip content={makeTooltip((v) => `${fmt(v)} kg`, (l) => prefs.dateLong(l))} cursor={{ stroke: 'var(--border-strong)' }} />
          <Line type="monotone" dataKey="kg" name="Peso" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
          <Line type="monotone" dataKey="media" name="Media 7 días" stroke={SERIES[1]} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
    <Card className="col-4" title="Ritmo y calorías" subtitle="Calculado con tu peso y lo que registras comer (últimas 4 semanas)" icon={<Scale size={18} />} tone="cyan">
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 24, flexWrap: 'wrap' }}>
          <div className="stat">
            <span className="stat-label">Peso actual</span>
            <span className="stat-value">{last ? `${fmt(last.kg)} kg` : '—'}</span>
          </div>
          <div className="stat">
            <span className="stat-label">Ritmo semanal</span>
            <span className="stat-value">{info.trend ? `${signed(info.trend.kgPerWeek)} kg` : '—'}</span>
          </div>
        </div>
        {!info.trend && <p className="small muted">Para calcular el ritmo hacen falta al menos 3 pesos repartidos en 5 días o más.</p>}
        {info.trend && (
          <p className="small muted">
            {info.trend.kgPerWeek < -0.05 ? 'Estás bajando' : info.trend.kgPerWeek > 0.05 ? 'Estás subiendo' : 'Tu peso está estable'} (a partir de {info.trend.points} pesos en {info.trend.days} días).
          </p>
        )}
        <div className="row" style={{ gap: 24, flexWrap: 'wrap' }}>
          <div className="stat">
            <span className="stat-label">Comes de media</span>
            <span className="stat-value">{info.avgIntake !== null ? `${prefs.number(info.avgIntake)} kcal` : '—'}</span>
          </div>
          <div className="stat">
            <span className="stat-label">Tu mantenimiento</span>
            <span className="stat-value">{info.maintenance !== null ? `${prefs.number(info.maintenance)} kcal` : '—'}</span>
          </div>
        </div>
        {info.trend && info.logged < 5 && <p className="small muted">Solo hay comidas registradas en {info.logged} días; con menos de 5 el cálculo no es fiable.</p>}
        <Segmented label="Objetivo de peso" value={rateKey} onChange={choose} options={RATES.map((r) => ({ key: r.key, label: r.label }))} />
        {suggested !== null ? (
          <>
            <p className="small">
              Para <strong>{rate.label.toLowerCase()}</strong> te tocarían <strong>{prefs.number(suggested)} kcal/día</strong>
              {current?.kcal ? ` (ahora tienes ${prefs.number(current.kcal)})` : ''}. Se conservan tus proteínas y grasas y el resto va a hidratos.
            </p>
            <Button variant="primary" size="sm" onClick={apply} loading={create.isPending}>
              Recalcular mis calorías
            </Button>
          </>
        ) : (
          <p className="small muted">Cuando haya ritmo de peso y al menos 5 días de comidas registradas, aquí aparecerá la recomendación de calorías.</p>
        )}
      </div>
    </Card>
    </>
  );
}
