// Inicio personalizable (docs/INICIO-PERSONALIZABLE.md): barra de diseños, el diseño activo en una
// cuadrícula de 12 columnas (apilado en el móvil) y el modo edición «Personalizar» (solo desde 1180 px).

import { useState } from 'react';
import { CLASSIC_ID, CLASSIC_ITEMS, CLASSIC_NAME, type HomeLayout } from '@shared/logic/layouts';
import { useLayouts, useList } from '../lib/data';
import { usePrefs } from '../lib/prefs';
import { useIsDesktop, useIsWide } from '../lib/useMediaQuery';
import { ErrorState, LoadingBlock } from '../components/ui';
import { LayoutBar } from './home/LayoutBar';
import { LayoutEditor } from './home/LayoutEditor';
import { LayoutView, type ViewMode } from './home/LayoutView';
import { CalendarTab } from './org/Calendar';
import { KpiRow, PlanFunnel } from './home/Resumen';

const CLASSIC: HomeLayout = { id: CLASSIC_ID, name: CLASSIC_NAME, items: CLASSIC_ITEMS };

export function HomePage() {
  const layouts = useLayouts();
  const desktop = useIsDesktop();
  const wide = useIsWide();
  const mode: ViewMode = !desktop ? 'mobile' : wide ? 'wide' : 'medium';
  const [editing, setEditing] = useState(false);
  const active = layouts.data?.layouts.find((l) => l.id === layouts.data?.activeId) ?? layouts.data?.layouts.find((l) => l.id === CLASSIC_ID);

  if (layouts.isPending) return <LoadingBlock lines={6} />;
  // Si no se pueden leer los diseños, el Inicio sigue funcionando con «Clásico».
  if (layouts.isError || !active)
    return (
      <>
        <ContextLine />
        <ErrorState error={layouts.error ?? new Error('No se encontró el diseño activo')} onRetry={() => layouts.refetch()} />
        <LayoutView items={CLASSIC.items} mode={mode} />
      </>
    );

  const isEditing = editing && wide;
  return (
    <>
      <ContextLine />
      {!isEditing && (
        <>
          <KpiRow />
          <PlanFunnel />
        </>
      )}
      {isEditing ? (
        <LayoutEditor key={active.id} layout={active} onDone={() => setEditing(false)} />
      ) : (
        <>
          <LayoutBar state={layouts.data} active={active} canEdit={wide} onEdit={() => setEditing(true)} />
          {active.items.length ? (
            <LayoutView items={active.items} mode={mode} />
          ) : (
            <p className="muted small">Este diseño no tiene ventanas.{wide ? ' Pulsa «Personalizar» para añadirlas.' : ' Añádelas desde el PC con la ventana a 1180 px o más de ancho.'}</p>
          )}
          {/* Rediseño: el calendario del mes vive en Inicio (ya no hay pestaña Calendario). */}
          <section aria-label="Calendario del mes" className="stack" style={{ gap: 20 }}>
            <CalendarTab />
          </section>
        </>
      )}
    </>
  );
}

function ContextLine() {
  const prefs = usePrefs();
  const tasks = useList('tasks', { from: prefs.today(), to: prefs.today() });
  const emails = useList('emails', { archived: false, needsReply: true });
  const pending = tasks.data?.filter((t) => t.status !== 'completada' && t.status !== 'cancelada').length;
  if (pending === undefined || emails.data === undefined) return null;
  const parts = [
    pending ? `${pending} ${pending === 1 ? 'tarea pendiente' : 'tareas pendientes'} hoy` : 'sin tareas pendientes para hoy',
    emails.data.length ? `${emails.data.length} ${emails.data.length === 1 ? 'correo espera' : 'correos esperan'} respuesta` : null,
  ].filter(Boolean);
  return <p className="muted small">Resumen rápido: {parts.join(' · ')}.</p>;
}
