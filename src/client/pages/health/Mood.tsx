// Ánimo y energía (rediseño 2026-12, DISENO §5.2): las tres franjas de hoy y los últimos siete días
// en dos gráficos separados. Lo mismo se puede apuntar por Telegram.

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ENERGY_SCALE, MOOD_SCALE, MOOD_SLOTS, moodSummary, slotDeHora, type MoodLog, type MoodSlot } from '@shared/logic/mood';
import { addDays } from '@shared/time';
import { api, qs } from '../../lib/api';
import { usePrefs } from '../../lib/prefs';
import { useToast } from '../../components/Toast';
import { ErrorState, Skeleton } from '../../components/ui';

const FRANJA: Record<MoodSlot, string> = { '10': '10:00', '15': '15:00', '21': '21:00' };
const dowFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'short', timeZone: 'UTC' });

export function MoodTab() {
  const prefs = usePrefs();
  const today = prefs.today();
  const from = addDays(today, -6);
  const q = useQuery({ queryKey: ['mood', from, today], queryFn: () => api.get<MoodLog[]>(`/mood${qs({ from, to: today })}`) });
  const qc = useQueryClient();
  const toast = useToast();
  const guardar = useMutation({
    mutationFn: (v: { slot: MoodSlot; mood: number; energy: number }) => api.put<MoodLog>('/mood', { date: today, ...v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['mood'] }),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });

  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton height={360} />;

  const hoy = q.data.filter((l) => l.date === today);
  const resumen = moodSummary(q.data, today, 7);
  const ahora = slotDeHora(prefs.time(new Date().toISOString()));

  return (
    <div className="stack">
      <div className="animo-franjas">
        {MOOD_SLOTS.map((s) => (
          <Franja key={s} slot={s} log={hoy.find((l) => l.slot === s)} abierta={s === ahora} onGuardar={(v) => guardar.mutate({ slot: s, ...v })} />
        ))}
      </div>
      <div className="animo-graficos">
        <Grafico titulo="Ánimo" sub="Media de cada día, de 1 a 5" dias={resumen} k="mood" />
        <Grafico titulo="Energía" sub="Media de cada día, de 1 a 5" dias={resumen} k="energy" />
      </div>
      <p className="xsmall faint">Telegram te lo pregunta a las 10, 15 y 21 h una sola vez; si no contestas en una hora, no insiste.</p>
    </div>
  );
}

function Franja({ slot, log, abierta, onGuardar }: { slot: MoodSlot; log?: MoodLog; abierta: boolean; onGuardar: (v: { mood: number; energy: number }) => void }) {
  const [mood, setMood] = useState<number | null>(log?.mood ?? null);
  const [energy, setEnergy] = useState<number | null>(log?.energy ?? null);
  const cambiado = mood != null && energy != null && (mood !== log?.mood || energy !== log?.energy);
  return (
    <section className={`card animo-franja${abierta ? ' abierta' : ''}`} aria-label={`Franja de las ${FRANJA[slot]}`}>
      <div className="card-head spread">
        <h2 className="card-title">{FRANJA[slot]}</h2>
        <span className="xsmall faint">{log ? `Apuntado${log.origin === 'telegram' ? ' por Telegram' : ''}` : abierta ? 'Ahora' : 'Sin apuntar'}</span>
      </div>
      <div className="caras" role="radiogroup" aria-label="Ánimo">
        {MOOD_SCALE.map((m) => (
          <button key={m.v} type="button" role="radio" aria-checked={mood === m.v} className="cara" onClick={() => setMood(m.v)}>
            <span aria-hidden>{m.cara}</span>
            <small>{m.t}</small>
          </button>
        ))}
      </div>
      <div className="energia" role="radiogroup" aria-label="Energía">
        {ENERGY_SCALE.map((t, i) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={energy === i + 1}
            aria-label={`Energía ${t}`}
            title={t}
            className={`barra-e${energy != null && i < energy ? ' on' : ''}`}
            style={{ ['--h' as string]: `${30 + i * 17}%` }}
            onClick={() => setEnergy(i + 1)}
          />
        ))}
        <span className="small muted">{energy ? ENERGY_SCALE[energy - 1] : 'Energía'}</span>
      </div>
      <button type="button" className="btn" data-variant="primary" data-size="sm" disabled={!cambiado} onClick={() => onGuardar({ mood: mood!, energy: energy! })}>
        {log ? 'Corregir' : 'Apuntar'}
      </button>
    </section>
  );
}

function Grafico({ titulo, sub, dias, k }: { titulo: string; sub: string; dias: ReturnType<typeof moodSummary>; k: 'mood' | 'energy' }) {
  return (
    <section className="card">
      <h2 className="card-title">{titulo}</h2>
      <p className="card-subtitle">{sub}</p>
      <div className="animo-barras" aria-hidden>
        {dias.map((d, i) => (
          <div key={d.date} className="col">
            <b>{d[k] != null ? String(d[k]).replace('.', ',') : ''}</b>
            <span className="barra" style={{ ['--h' as string]: `${((d[k] ?? 0) / 5) * 100}%`, ['--i' as string]: i }} />
            <small>{i === dias.length - 1 ? 'Hoy' : dowFmt.format(new Date(`${d.date}T12:00:00Z`)).replace('.', '')}</small>
          </div>
        ))}
      </div>
      <table className="sr-only">
        <caption>{titulo} de los últimos siete días</caption>
        <tbody>
          {dias.map((d) => (
            <tr key={d.date}>
              <th scope="row">{d.date}</th>
              <td>{d[k] ?? 'sin datos'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
