// Props comunes de las tarjetas que se pintan dentro de una ventana del Inicio.

export interface WidgetProps {
  className: string;
  /** Configuración libre de la ventana (LayoutItem.config). */
  config: Record<string, unknown>;
  /** Día elegido en la cabecera (usePrefs().selectedDate), para las vistas que dependen de la fecha. */
  date: string;
}
