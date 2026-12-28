// Piezas comunes de los graficos: marco, leyenda, tooltip y tabla accesible.

import type { ReactNode } from 'react';
import type { TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { BarChart3 } from 'lucide-react';

export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'] as const;

export const axisProps = {
  stroke: 'var(--chart-axis)',
  tick: { fill: 'var(--chart-axis)', fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: 'var(--chart-grid)' },
} as const;

export interface LegendEntry {
  label: string;
  color: string;
  shape?: 'line' | 'bar';
  dashed?: boolean;
}

export function ChartLegend({ items }: { items: LegendEntry[] }) {
  return (
    <div className="legend" aria-hidden>
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          <span
            className="legend-swatch"
            data-shape={i.shape ?? 'line'}
            style={i.dashed ? { background: `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 7px)` } : { background: i.color }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

export function ChartCard({
  title,
  subtitle,
  controls,
  legend,
  empty,
  table,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  controls?: ReactNode;
  legend?: LegendEntry[];
  /** Si se indica, se muestra el estado vacio dentro del espacio del grafico. */
  empty?: { title: string; text: string } | null;
  /** Tabla equivalente solo para lectores de pantalla. */
  table?: { caption: string; head: string[]; rows: (string | number)[][] };
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure className={`card chart-card ${className}`} style={{ margin: 0 }}>
      <div className="card-head" style={{ flexWrap: 'wrap' }}>
        <div className="grow" style={{ minWidth: 200 }}>
          <figcaption>
            <h2 className="card-title">{title}</h2>
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </figcaption>
        </div>
        {controls && <div className="card-actions">{controls}</div>}
      </div>
      {legend && !empty && <ChartLegend items={legend} />}
      <div className="chart-area">
        {empty ? (
          <div className="empty" style={{ height: '100%' }}>
            <BarChart3 size={24} aria-hidden />
            <strong>{empty.title}</strong>
            <div>{empty.text}</div>
          </div>
        ) : (
          children
        )}
      </div>
      {table && !empty && (
        <table className="sr-only">
          <caption>{table.caption}</caption>
          <thead>
            <tr>
              {table.head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}

/** Tooltip propio con tokens de texto (el color solo identifica la serie). */
export function makeTooltip(format: (v: number, key: string) => string, labelFormat?: (l: string) => string) {
  return function ChartTooltip({ active, payload, label }: TooltipContentProps<ValueType, NameType>) {
    if (!active || !payload?.length) return null;
    return (
      <div className="chart-tooltip">
        <div className="tt-title">{labelFormat ? labelFormat(String(label)) : label}</div>
        {payload
          .filter((p) => p.value !== null && p.value !== undefined)
          .map((p) => (
            <div key={String(p.dataKey)} className="tt-row">
              <span className="dot" style={{ background: p.color, width: 8, height: 8 }} />
              {p.name}
              <strong>{format(Number(p.value), String(p.dataKey))}</strong>
            </div>
          ))}
      </div>
    );
  };
}

/** Etiqueta directa al final de una linea (solo el ultimo punto). */
export function endLabel(text: string, lastIndex: number) {
  return function EndLabel(props: { x?: number | string; y?: number | string; index?: number }) {
    if (props.index !== lastIndex || props.x === undefined || props.y === undefined) return <g />;
    return (
      <text x={Number(props.x) + 8} y={Number(props.y)} dy={4} fill="var(--text-2)" fontSize={11}>
        {text}
      </text>
    );
  };
}
