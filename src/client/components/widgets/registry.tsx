// Registro de vistas del Inicio personalizable (docs/INICIO-PERSONALIZABLE.md): para cada WidgetType,
// su nombre, apartado, componente, tamaños y campos de configuración. <Widget> pinta la que toque.

import { Suspense, type ComponentType, type ReactNode } from 'react';
import type { LayoutItem, WidgetType } from '@shared/logic/layouts';
import { BANK_CHART_MONTHS } from '@shared/logic/widgetConfig';
import { lazyPage } from '../../lib/lazyPage';
import { usePrefs } from '../../lib/prefs';
import { BalanceCard, CaloriesCard, GmailSummary, GymCard, LeisureCard, NewsSummary, ProjectCard, SleepCard, TodayTasks } from './homeCards';
import { Card, LoadingBlock } from '../ui';
import { ProjectProgressWidget } from './ProjectProgressWidget';
import type { WidgetProps } from './types';

export type { WidgetProps } from './types';

export type WidgetSection = 'Inicio' | 'Organización' | 'Salud' | 'Actualidad' | 'Cerebro' | 'God eye' | 'Estadísticas';

/** Campo del formulario de configuración de una ventana (lo pinta la fase 3). */
export type WidgetConfigField =
  | { key: string; label: string; kind: 'select'; options: { value: string; label: string }[]; default: string }
  | { key: string; label: string; kind: 'number'; min: number; max: number; default: number }
  /** Selector de proyecto; vacío = proyecto activo. */
  | { key: string; label: string; kind: 'project'; emptyLabel: string }
  /** Carpeta del cerebro; vacío = todas. */
  | { key: string; label: string; kind: 'folder'; emptyLabel: string };

export interface WidgetSize {
  w: number;
  h: number;
}

export interface WidgetDefinition {
  label: string;
  section: WidgetSection;
  /** Recibe className (para ocupar la celda), la config de la ventana y la fecha elegida. */
  component: ComponentType<WidgetProps>;
  defaultSize: WidgetSize;
  minSize: WidgetSize;
  configFields?: WidgetConfigField[];
}

// Las vistas pesadas (iframe, lienzo, recharts) se cargan solo si el diseño las usa.
const lazyWidget = <M,>(factory: () => Promise<M>, name: keyof M) => lazyPage(factory, name) as unknown as ComponentType<WidgetProps>;
const GodEyeWidget = lazyWidget(() => import('./GodEyeWidget'), 'GodEyeWidget');
const BrainWidget = lazyWidget(() => import('./BrainWidget'), 'BrainWidget');
const BankChartWidget = lazyWidget(() => import('./BankChartWidget'), 'BankChartWidget');

export const WIDGETS: Record<WidgetType, WidgetDefinition> = {
  news: { label: 'Resumen de noticias', section: 'Inicio', component: ({ className }) => <NewsSummary className={className} />, defaultSize: { w: 7, h: 6 }, minSize: { w: 4, h: 4 } },
  gmail: { label: 'Gmail', section: 'Inicio', component: ({ className }) => <GmailSummary className={className} />, defaultSize: { w: 5, h: 6 }, minSize: { w: 3, h: 4 } },
  calories: { label: 'Calorías', section: 'Inicio', component: ({ className, date }) => <CaloriesCard className={className} date={date} />, defaultSize: { w: 4, h: 5 }, minSize: { w: 3, h: 4 } },
  gym: { label: 'Rutina del gimnasio', section: 'Inicio', component: ({ className, date }) => <GymCard className={className} date={date} />, defaultSize: { w: 4, h: 5 }, minSize: { w: 3, h: 3 } },
  sleep: { label: 'Calidad del sueño', section: 'Inicio', component: ({ className, date }) => <SleepCard className={className} date={date} />, defaultSize: { w: 4, h: 5 }, minSize: { w: 3, h: 4 } },
  tasks: { label: 'Tareas de hoy', section: 'Inicio', component: ({ className, date }) => <TodayTasks className={className} date={date} />, defaultSize: { w: 6, h: 5 }, minSize: { w: 3, h: 3 } },
  balance: { label: 'Saldo total', section: 'Inicio', component: ({ className }) => <BalanceCard className={className} />, defaultSize: { w: 3, h: 5 }, minSize: { w: 3, h: 3 } },
  project: { label: 'Progreso del proyecto activo', section: 'Inicio', component: ({ className }) => <ProjectCard className={className} />, defaultSize: { w: 3, h: 5 }, minSize: { w: 3, h: 4 } },
  leisure: { label: 'Tiempo de ocio del día', section: 'Inicio', component: ({ className, date }) => <LeisureCard className={className} date={date} />, defaultSize: { w: 12, h: 5 }, minSize: { w: 6, h: 4 } },
  'project-progress': {
    label: 'Progreso de un proyecto',
    section: 'Organización',
    component: ProjectProgressWidget,
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 3 },
    configFields: [{ key: 'projectId', label: 'Proyecto', kind: 'project', emptyLabel: 'Proyecto activo' }],
  },
  godeye: {
    label: "God's Eye View",
    section: 'God eye',
    component: GodEyeWidget,
    defaultSize: { w: 6, h: 6 },
    minSize: { w: 4, h: 4 },
    configFields: [
      {
        key: 'view',
        label: 'Vista',
        kind: 'select',
        default: 'monforte',
        options: [
          { value: 'monforte', label: 'Monforte de Lemos' },
          { value: 'camaras', label: 'Todas las cámaras' },
          { value: 'trafico', label: 'Monforte · tráfico real' },
          { value: 'tierra', label: 'Tierra completa' },
        ],
      },
    ],
  },
  brain: {
    label: 'Araña del cerebro',
    section: 'Cerebro',
    component: BrainWidget,
    defaultSize: { w: 6, h: 6 },
    minSize: { w: 4, h: 4 },
    configFields: [{ key: 'folder', label: 'Carpeta', kind: 'folder', emptyLabel: 'Todas las carpetas' }],
  },
  'bank-chart': {
    label: 'Gráfica del banco',
    section: 'Estadísticas',
    component: BankChartWidget,
    defaultSize: { w: 6, h: 5 },
    minSize: { w: 4, h: 4 },
    configFields: [
      {
        key: 'chart',
        label: 'Gráfica',
        kind: 'select',
        default: 'gastos-ingresos',
        options: [
          { value: 'gastos-ingresos', label: 'Gastos e ingresos por mes' },
          { value: 'saldo', label: 'Evolución del saldo' },
        ],
      },
      { key: 'months', label: 'Meses', kind: 'number', min: BANK_CHART_MONTHS.min, max: BANK_CHART_MONTHS.max, default: BANK_CHART_MONTHS.default },
    ],
  },
};

/** Vistas agrupadas por apartado, en el orden del registro (para el catálogo «+ Añadir»). */
/** Vistas que ya no se ofrecen (rediseño 2026-12), aunque se siguen pintando si un diseño las tiene. */
const HIDDEN_FROM_CATALOG = new Set<WidgetType>(['godeye']);

export function widgetCatalog(): { section: WidgetSection; types: WidgetType[] }[] {
  const groups = new Map<WidgetSection, WidgetType[]>();
  for (const [type, def] of Object.entries(WIDGETS) as [WidgetType, WidgetDefinition][]) {
    if (HIDDEN_FROM_CATALOG.has(type)) continue;
    groups.set(def.section, [...(groups.get(def.section) ?? []), type]);
  }
  return [...groups].map(([section, types]) => ({ section, types }));
}

/** Pinta la vista de una ventana ocupando todo el alto de su celda. */
export function Widget({ item, className = '' }: { item: LayoutItem; className?: string }) {
  const date = usePrefs().selectedDate;
  const def = WIDGETS[item.type] as WidgetDefinition | undefined;
  const cls = `widget-card ${className}`.trim();
  if (!def) return <Fallback className={cls}>Vista desconocida: {String(item.type)}</Fallback>;
  const Component = def.component;
  return (
    <Suspense fallback={<Fallback className={cls} label={def.label} />}>
      <Component className={cls} date={date} config={item.config ?? {}} />
    </Suspense>
  );
}

function Fallback({ className, label, children }: { className: string; label?: string; children?: ReactNode }) {
  return (
    <Card className={className} title={label}>
      {children ?? <LoadingBlock lines={3} />}
    </Card>
  );
}
