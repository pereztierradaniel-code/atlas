import { describe, expect, it } from 'vitest';
import { bankChartConfig, brainConfig, godEyeConfig, projectProgressConfig } from '../src/shared/logic/widgetConfig';

// Configuración de las ventanas nuevas del Inicio personalizable (docs/INICIO-PERSONALIZABLE.md).

describe('project-progress', () => {
  it('vacío o sin config = proyecto activo', () => {
    expect(projectProgressConfig(undefined)).toEqual({ projectId: null });
    expect(projectProgressConfig({ projectId: '  ' })).toEqual({ projectId: null });
    expect(projectProgressConfig({ projectId: 42 })).toEqual({ projectId: null });
  });
  it('usa el id indicado', () => {
    expect(projectProgressConfig({ projectId: 'p1' })).toEqual({ projectId: 'p1' });
  });
});

describe('godeye', () => {
  it('acepta las cuatro vistas rápidas', () => {
    for (const view of ['monforte', 'camaras', 'trafico', 'tierra'] as const) expect(godEyeConfig({ view })).toEqual({ view });
  });
  it('vuelve a Monforte si falta o no es válida', () => {
    expect(godEyeConfig({})).toEqual({ view: 'monforte' });
    expect(godEyeConfig({ view: 'marte' })).toEqual({ view: 'monforte' });
  });
});

describe('brain', () => {
  it('carpeta opcional', () => {
    expect(brainConfig({})).toEqual({ folder: null });
    expect(brainConfig({ folder: 'Memoria' })).toEqual({ folder: 'Memoria' });
  });
});

describe('bank-chart', () => {
  it('por defecto: gastos e ingresos de 6 meses', () => {
    expect(bankChartConfig(undefined)).toEqual({ chart: 'gastos-ingresos', months: 6 });
    expect(bankChartConfig({ chart: 'tarta', months: 'muchos' })).toEqual({ chart: 'gastos-ingresos', months: 6 });
  });
  it('saldo y meses dentro de 1–24 (enteros)', () => {
    expect(bankChartConfig({ chart: 'saldo', months: 12 })).toEqual({ chart: 'saldo', months: 12 });
    expect(bankChartConfig({ months: 0 }).months).toBe(1);
    expect(bankChartConfig({ months: 99 }).months).toBe(24);
    expect(bankChartConfig({ months: 3.6 }).months).toBe(4);
    expect(bankChartConfig({ months: '9' }).months).toBe(9);
  });
});
