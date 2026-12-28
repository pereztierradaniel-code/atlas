// Diálogo «¿Cuánto te llevó?» al completar una tarea (rediseño 2026-12, DISENO §4).
// 15 a 120 min, otra (1 a 720) o completar sin tiempo. Tras guardar, «Deshacer» durante 8 s.

import { useEffect, useRef, useState } from 'react';
import { DURACIONES, durationSchema, etiquetaDuracion } from '@shared/logic/duration';
import type { TimeEntry } from '@shared/types';
import { api } from '../lib/api';
import { useInvalidate } from '../lib/data';
import { useToast } from './Toast';

const DESHACER_MS = 8000;

export function useDurationAsk() {
  const [tarea, setTarea] = useState<{ id: string; title: string } | null>(null);
  return { tarea, preguntar: (t: { id: string; title: string }) => setTarea(t), cerrar: () => setTarea(null) };
}

export function DurationDialog({ tarea, onClose }: { tarea: { id: string; title: string } | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [otra, setOtra] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [hecho, setHecho] = useState<{ entry: TimeEntry; min: number } | null>(null);
  const invalidate = useInvalidate();
  const toast = useToast();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (tarea && !d.open) {
      setOtra('');
      setError(null);
      d.showModal();
    } else if (!tarea && d.open) d.close();
  }, [tarea]);

  useEffect(() => {
    if (!hecho) return;
    const t = setTimeout(() => setHecho(null), DESHACER_MS);
    return () => clearTimeout(t);
  }, [hecho]);

  const guardar = async (minutes: number) => {
    const r = durationSchema.safeParse({ minutes });
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'De 1 a 720 minutos');
    if (!tarea) return;
    setGuardando(true);
    try {
      const entry = await api.post<TimeEntry>(`/tasks/${tarea.id}/duration`, { minutes });
      invalidate('timeEntries');
      setHecho({ entry, min: minutes });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const deshacer = async () => {
    if (!hecho) return;
    try {
      await api.del(`/timeEntries/${hecho.entry.id}`);
      invalidate('timeEntries');
      toast.show('Tiempo quitado');
    } catch (e) {
      toast.show((e as Error).message, 'error');
    }
    setHecho(null);
  };

  return (
    <>
      <dialog ref={ref} className="dur-dialog" aria-labelledby="dur-t" onClose={onClose} onCancel={onClose}>
        <h2 id="dur-t" className="card-title">¿Cuánto te llevó?</h2>
        <p className="card-subtitle">{tarea?.title}</p>
        <div className="dur-opciones">
          {DURACIONES.map((m) => (
            <button key={m} type="button" className="btn" disabled={guardando} onClick={() => void guardar(m)}>
              {etiquetaDuracion(m)}
            </button>
          ))}
        </div>
        <form
          className="row"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            void guardar(Number(otra));
          }}
        >
          <input className="input" type="number" inputMode="numeric" min={1} max={720} step={1} placeholder="Otra (minutos)" aria-label="Otra duración en minutos" value={otra} onChange={(e) => setOtra(e.target.value)} />
          <button type="submit" className="btn" data-variant="primary" disabled={!otra || guardando}>
            Guardar
          </button>
        </form>
        {error && (
          <p className="small" role="alert" style={{ color: 'var(--mal)' }}>
            {error}
          </p>
        )}
        <button type="button" className="btn" data-variant="ghost" onClick={onClose}>
          Completar sin tiempo
        </button>
      </dialog>
      {hecho && (
        <div className="dur-deshacer" role="status">
          Apuntado {etiquetaDuracion(hecho.min)}.
          <button type="button" className="btn" data-variant="ghost" data-size="sm" onClick={() => void deshacer()}>
            Deshacer
          </button>
        </div>
      )}
    </>
  );
}
