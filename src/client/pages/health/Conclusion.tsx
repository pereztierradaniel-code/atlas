// Conclusión del día (rediseño 2026-12, DISENO §5.4): cifra, frase de causa, barras que suman o restan
// frente a la media de 30 días, franjas de ánimo, qué salió bien y qué probar. Las cifras las calcula el
// servidor; la IA solo redacta. Sin datos se dice qué falta.

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FACTORES, describir, type Conclusion, type TextoConclusion } from '@shared/logic/conclusion';
import { MOOD_SCALE, ENERGY_SCALE } from '@shared/logic/mood';
import { addDays } from '@shared/time';
import { api, qs } from '../../lib/api';
import { usePrefs } from '../../lib/prefs';
import { Badge, Button, ErrorState, Skeleton } from '../../components/ui';

type Respuesta = Conclusion & { texto: TextoConclusion };
const largaFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const FRANJA: Record<string, string> = { '10': '10:00', '15': '15:00', '21': '21:00' };

export function ConclusionTab() {
  const prefs = usePrefs();
  const hoy = prefs.today();
  // Antes de las 21 h el día aún no ha acabado: se abre por el de ayer.
  const [date, setDate] = useState(() => (new Date().getHours() < 21 ? addDays(hoy, -1) : hoy));
  const q = useQuery({ queryKey: ['conclusion', date], queryFn: () => api.get<Respuesta>(`/conclusion${qs({ date })}`) });
  const c = q.data;
  const maxPeso = Math.max(...FACTORES.map((f) => f.peso));

  return (
    <div className="stack">
      <section className="card concl-cabeza">
        <div className="card-head">
          <div className="grow">
            <h2 className="card-title">Conclusión del día</h2>
            <p className="card-subtitle">{largaFmt.format(new Date(`${date}T12:00:00Z`))} · frente a tu media de 30 días</p>
          </div>
          <Button size="sm" onClick={() => setDate(addDays(date, -1))}>
            Día anterior
          </Button>
          <Button size="sm" onClick={() => setDate(addDays(date, 1))} disabled={date >= hoy}>
            Siguiente
          </Button>
        </div>
        {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {q.isLoading && <Skeleton height={90} />}
        {c && (
          <div className="concl-resumen">
            <div className="concl-cifra" aria-label={c.cifra === null ? 'Sin cifra: faltan datos' : `Cifra del día: ${c.cifra} de 100`}>
              {c.cifra ?? '—'}
              <small>/100</small>
            </div>
            <div className="grow">
              <p className="concl-frase">{c.texto.frase}</p>
              <Badge tone={c.texto.origen === 'ia' ? 'violet' : 'blue'} title={c.texto.origen === 'ia' ? 'Redactado por la IA con las cifras del servidor' : 'Texto automático con las cifras del servidor'}>
                {c.texto.origen === 'ia' ? 'Redactado por IA' : 'Automático'}
              </Badge>
            </div>
          </div>
        )}
      </section>

      {c && (
        <div className="org-cols">
          <section className="card" aria-labelledby="concl-factores">
            <h2 className="card-title" id="concl-factores">
              Qué suma y qué resta
            </h2>
            <ul className="concl-barras">
              {c.factores.map((f) => {
                const peso = FACTORES.find((d) => d.clave === f.clave)!.peso;
                const ancho = (Math.abs(f.aporte) / maxPeso) * 50;
                return (
                  <li key={f.clave} title={describir(f)}>
                    <span className="concl-etq">{f.etiqueta}</span>
                    <span className="concl-pista" aria-hidden>
                      <span className={`concl-barra ${f.aporte >= 0 ? 'mas' : 'menos'}`} style={{ width: `${ancho}%`, [f.aporte >= 0 ? 'left' : 'right']: '50%' }} />
                    </span>
                    <span className="concl-val">{f.hoy === null ? 'sin datos' : f.aporte > 0 ? `+${f.aporte}` : f.aporte}</span>
                    <span className="sr-only">
                      {describir(f)}. Aporta {f.aporte} de un máximo de {peso} puntos.
                    </span>
                  </li>
                );
              })}
            </ul>
            {c.faltan.length > 0 && <p className="muted small">Sin datos hoy: {c.faltan.join(', ')}.</p>}
          </section>

          <section className="card" aria-labelledby="concl-franjas">
            <h2 className="card-title" id="concl-franjas">
              Franjas
            </h2>
            {c.franjas.length ? (
              <ul className="concl-franjas">
                {c.franjas.map((f) => (
                  <li key={f.slot}>
                    <strong>{FRANJA[f.slot] ?? f.slot}</strong>
                    <span>
                      {MOOD_SCALE[f.mood - 1]?.cara} {MOOD_SCALE[f.mood - 1]?.t}
                    </span>
                    <span className="muted">Energía: {ENERGY_SCALE[f.energy - 1]}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Sin registros de ánimo este día (10, 15 y 21 h).</p>
            )}
          </section>
        </div>
      )}

      {c && c.cifra !== null && (
        <div className="org-cols">
          <section className="card" aria-labelledby="concl-bien">
            <h2 className="card-title" id="concl-bien">
              Qué hiciste bien
            </h2>
            {c.texto.bien.length ? (
              <ul className="org-porque">
                {c.texto.bien.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nada por encima de tu media hoy.</p>
            )}
          </section>
          <section className="card" aria-labelledby="concl-probar">
            <h2 className="card-title" id="concl-probar">
              Qué probar mañana
            </h2>
            {c.texto.probar.length ? (
              <ul className="org-porque">
                {c.texto.probar.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">Sigue así: nada restó frente a tu media.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
