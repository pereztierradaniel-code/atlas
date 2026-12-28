import { describe, expect, it } from 'vitest';
import { CLASSIC_ITEMS, GRID_COLUMNS, WIDGET_TYPES } from '../src/shared/logic/layouts';
import { WIDGETS, widgetCatalog } from '../src/client/components/widgets/registry';

// Registro de vistas del Inicio personalizable (docs/INICIO-PERSONALIZABLE.md).

describe('registro de vistas', () => {
  it('tiene una entrada para cada WidgetType y nada más', () => {
    expect(Object.keys(WIDGETS).sort()).toEqual([...WIDGET_TYPES].sort());
  });
  it('tamaños dentro de la cuadrícula y mínimo ≤ por defecto', () => {
    for (const def of Object.values(WIDGETS)) {
      expect(def.defaultSize.w).toBeLessThanOrEqual(GRID_COLUMNS);
      expect(def.defaultSize.h).toBeLessThanOrEqual(12);
      expect(def.minSize.w).toBeGreaterThanOrEqual(1);
      expect(def.minSize.h).toBeGreaterThanOrEqual(1);
      expect(def.minSize.w).toBeLessThanOrEqual(def.defaultSize.w);
      expect(def.minSize.h).toBeLessThanOrEqual(def.defaultSize.h);
    }
  });
  it('las 9 tarjetas de siempre nacen con el tamaño que tienen en «Clásico»', () => {
    for (const i of CLASSIC_ITEMS) expect(WIDGETS[i.type].defaultSize).toEqual({ w: i.w, h: i.h });
  });
  it('el catálogo agrupa todas las vistas por apartado sin repetir', () => {
    const all = widgetCatalog().flatMap((g) => g.types);
    // God eye sale del dashboard (rediseño 2026-12): no se ofrece, pero un diseño guardado con él sigue pintándose.
    expect(all.sort()).toEqual([...WIDGET_TYPES].filter((t) => t !== 'godeye').sort());
    expect(widgetCatalog().some((g) => g.types.includes('godeye'))).toBe(false);
    expect(WIDGETS.godeye).toBeDefined();
  });
});
