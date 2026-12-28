// Pinta un diseño del Inicio según el ancho de la pantalla:
// - 'wide' (≥ 1180 px): cuadrícula de 12 columnas con cada ventana en su x y w; las filas se comprimen
//   a bandas (rowBands) para que el alto fijo no deje huecos vacíos.
// - 'medium' (900–1180 px): orden de lectura con colocación automática; media fila si w ≤ 4, si no la fila
//   entera (viewSpan, la misma regla que las antiguas col-*).
// - 'mobile' (< 900 px): apiladas en una columna en orden de lectura (stackForMobile).
// El modo edición (LayoutEditor) usa la rejilla de filas fijas con cellStyle.

import type { CSSProperties } from 'react';
import { rowBands, stackForMobile, viewSpan, type LayoutItem, type WidgetType } from '@shared/logic/layouts';
import { Widget } from '../../components/widgets/registry';

export type ViewMode = 'wide' | 'medium' | 'mobile';

/** Alto de una fila de la cuadrícula y hueco entre ventanas (igual que .grid: var(--sp-5)). */
export const ROW_HEIGHT = 56;
export const GRID_GAP = 20;

/** Alto en píxeles de una ventana de h filas (incluye los huecos entre filas). */
export const rowsPx = (h: number) => h * ROW_HEIGHT + (h - 1) * GRID_GAP;

/** Variables CSS de la rejilla de edición: el fondo de líneas usa --row-step (fila + hueco). */
export const editGridVars = { '--row-step': `${ROW_HEIGHT + GRID_GAP}px` } as CSSProperties;

/** Vistas que estiran su contenido (marco, lienzo, gráfica): necesitan un alto mínimo propio. */
const FILL_TYPES = new Set<WidgetType>(['godeye', 'brain', 'bank-chart']);
const fillMin = (it: LayoutItem, floor = 0): CSSProperties | undefined => (FILL_TYPES.has(it.type) ? { minHeight: Math.max(floor, rowsPx(it.h)) } : undefined);

/** Posición exacta en la rejilla de filas fijas (modo edición). */
export const cellStyle = (it: LayoutItem): CSSProperties => ({ gridColumn: `${it.x + 1} / span ${it.w}`, gridRow: `${it.y + 1} / span ${it.h}` });

export function LayoutView({ items, mode }: { items: LayoutItem[]; mode: ViewMode }) {
  if (mode === 'mobile')
    return (
      <div className="layout-stack">
        {stackForMobile(items).map((it) => (
          <div key={it.id} className="layout-stack-item" style={FILL_TYPES.has(it.type) ? { height: Math.max(280, rowsPx(it.h)) } : undefined}>
            <Widget item={it} />
          </div>
        ))}
      </div>
    );
  if (mode === 'medium')
    return (
      <div className="layout-grid" data-mode="view">
        {stackForMobile(items).map((it) => (
          <div key={it.id} className="layout-cell" style={{ gridColumn: `span ${viewSpan(it.w)}`, ...fillMin(it, 280) }}>
            <Widget item={it} />
          </div>
        ))}
      </div>
    );
  const bands = rowBands(items);
  return (
    <div className="layout-grid" data-mode="view">
      {items.map((it) => {
        const band = bands[it.id] ?? { start: 1, end: 2 };
        return (
          <div key={it.id} className="layout-cell" style={{ gridColumn: `${it.x + 1} / span ${it.w}`, gridRow: `${band.start} / ${band.end}`, ...fillMin(it) }}>
            <Widget item={it} />
          </div>
        );
      })}
    </div>
  );
}
