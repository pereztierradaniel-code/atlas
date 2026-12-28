// Lectura tolerante de la configuración (`config`) de las ventanas del Inicio personalizable.
// La API guarda `config` como un objeto libre: aquí se normaliza a valores válidos con sus valores por defecto.

export const GODEYE_VIEW_KEYS = ['monforte', 'camaras', 'trafico', 'tierra'] as const;
export type GodEyeViewKey = (typeof GODEYE_VIEW_KEYS)[number];

export const BANK_CHART_KINDS = ['gastos-ingresos', 'saldo'] as const;
export type BankChartKind = (typeof BANK_CHART_KINDS)[number];

export const BANK_CHART_MONTHS = { min: 1, max: 24, default: 6 } as const;

type Config = Record<string, unknown> | undefined;

const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** project-progress: id del proyecto, o null para usar el proyecto activo. */
export function projectProgressConfig(config: Config): { projectId: string | null } {
  return { projectId: nonEmpty(config?.projectId) };
}

/** godeye: vista rápida; «monforte» si falta o no es válida. */
export function godEyeConfig(config: Config): { view: GodEyeViewKey } {
  const v = config?.view;
  return { view: (GODEYE_VIEW_KEYS as readonly unknown[]).includes(v) ? (v as GodEyeViewKey) : 'monforte' };
}

/** brain: carpeta a destacar en la araña, o null para todas. */
export function brainConfig(config: Config): { folder: string | null } {
  return { folder: nonEmpty(config?.folder) };
}

/** bank-chart: tipo de gráfica («gastos-ingresos» por defecto) y meses (entero 1–24, 6 por defecto). */
export function bankChartConfig(config: Config): { chart: BankChartKind; months: number } {
  const c = config?.chart;
  const chart: BankChartKind = (BANK_CHART_KINDS as readonly unknown[]).includes(c) ? (c as BankChartKind) : 'gastos-ingresos';
  const raw = typeof config?.months === 'string' ? Number(config.months) : config?.months;
  const months =
    typeof raw === 'number' && Number.isFinite(raw)
      ? Math.min(BANK_CHART_MONTHS.max, Math.max(BANK_CHART_MONTHS.min, Math.round(raw)))
      : BANK_CHART_MONTHS.default;
  return { chart, months };
}
