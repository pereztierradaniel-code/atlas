// Selector de la tarea del dashboard vinculada a una terminal (fase 7, paso 7).

import { tareasParaElegir, type TareaBreve } from './useTareas';

interface Props {
  etiqueta: string;
  tareas: readonly TareaBreve[];
  valor: string | null;
  onCambio: (taskId: string | null) => void;
  disabled?: boolean;
}

const fecha = (d: string | null) => (d ? ` · ${new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : '');

export function SelectorTarea({ etiqueta, tareas, valor, onCambio, disabled }: Props) {
  const lista = tareasParaElegir(tareas, valor);
  return (
    <label className="tm-field">
      <span>{etiqueta}</span>
      <select value={valor ?? ''} disabled={disabled} onChange={(e) => onCambio(e.target.value || null)}>
        <option value="">Sin tarea</option>
        {lista.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title.length > 70 ? `${t.title.slice(0, 69)}…` : t.title}
            {t.status === 'completada' ? ' (hecha)' : fecha(t.dueDate)}
          </option>
        ))}
      </select>
    </label>
  );
}
