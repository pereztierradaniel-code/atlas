// Ventana «Gráfica del banco»: config.chart 'gastos-ingresos' (barras por mes) o 'saldo' (línea), config.months 1–24.
// Mismos datos y cálculo que la gráfica de Finanzas de Estadísticas.

import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { balanceSummary, lastNMonths, monthlySeries } from '@shared/logic/finance';
import { bankChartConfig } from '@shared/logic/widgetConfig';
import { useList } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { axisProps, ChartCard, makeTooltip, SERIES } from '../Chart';
import { ErrorState, LoadingBlock } from '../ui';
import type { WidgetProps } from './types';

const grid = <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="0" vertical={false} />;

export function BankChartWidget({ className, config }: WidgetProps) {
  const { chart, months } = bankChartConfig(config);
  const prefs = usePrefs();
  const monthList = lastNMonths(prefs.today(), months);
  const txs = useList('transactions', { from: `${monthList[0]}-01` });
  const accounts = useList('accounts');
  const data = useMemo(() => {
    if (!txs.data || !accounts.data) return [];
    const { counted } = balanceSummary(accounts.data, prefs.settings.currency);
    return monthlySeries(txs.data, counted, monthList);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txs.data, accounts.data, months, prefs.settings.currency]);

  const monthLabel = (m: string) => new Intl.DateTimeFormat(prefs.settings.locale, { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${m}-15T12:00:00Z`));
  const money = (v: number) => prefs.money(v);
  const flow = chart === 'gastos-ingresos';
  const error = txs.error ?? accounts.error;
  const loading = txs.isLoading || accounts.isLoading;
  const hasData = flow ? data.some((d) => d.income || d.expense) : data.some((d) => d.balance !== null);
  const empty =
    loading || error
      ? null
      : !hasData
        ? { title: 'Sin movimientos', text: 'Registra o importa movimientos en Banco para ver esta gráfica.' }
        : null;
  const period = months === 1 ? 'último mes' : `últimos ${months} meses`;

  return (
    <ChartCard
      className={`${className} widget-fill`}
      title={flow ? 'Ingresos y gastos' : 'Saldo'}
      subtitle={flow ? `Por mes, sin transferencias internas · ${period}` : `Al cierre de cada mes · ${period}`}
      legend={flow ? [{ label: 'Ingresos', color: SERIES[0], shape: 'bar' }, { label: 'Gastos', color: SERIES[3], shape: 'bar' }] : undefined}
      empty={empty}
      table={{ caption: 'Evolución financiera mensual', head: ['Mes', 'Ingresos', 'Gastos', 'Saldo'], rows: data.map((d) => [d.month, money(d.income), money(d.expense), d.balance === null ? '—' : money(d.balance)]) }}
    >
      {error ? (
        <ErrorState error={error} onRetry={() => (void txs.refetch(), void accounts.refetch())} />
      ) : loading ? (
        <LoadingBlock lines={4} />
      ) : (
        <ResponsiveContainer width="100%" height="100%">
          {flow ? (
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
      )}
    </ChartCard>
  );
}
