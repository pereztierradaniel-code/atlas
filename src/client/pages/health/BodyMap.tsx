// Cuerpo humano del Gimnasio (rediseño 2026-12, DISENO §5.5): vista frontal y trasera, 17 grupos,
// color por series hechas. Se elige un músculo con ratón o teclado (Intro o espacio).
// Los trazados salen de la maqueta (cuerpoDibujo.ts, generado); son constantes del repositorio.

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { GRUPOS, NIVELES, NOMBRE_GRUPO, nivelSeries, type Grupo, type SeriesMusculo } from '@shared/logic/muscles';
import { addDays } from '@shared/time';
import { api, qs } from '../../lib/api';
import { usePrefs } from '../../lib/prefs';
import { ErrorState, Segmented, Skeleton } from '../../components/ui';
import { CUERPO, type Vista } from './cuerpoDibujo';

type Periodo = '7' | '30';
type Resp = SeriesMusculo & { sesiones: number };

const FIBRAS = Array.from({ length: 18 }, (_, i) => i * 10);

function Defs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden focusable="false">
      <defs>
        {FIBRAS.map((a) => (
          <pattern key={a} id={`fib${a}`} width="2.6" height="2.6" patternUnits="userSpaceOnUse" patternTransform={`rotate(${a})`}>
            <path d="M0 .6H2.6" className="fibra" />
          </pattern>
        ))}
        <linearGradient id="piel" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" className="p1" />
          <stop offset="1" className="p2" />
        </linearGradient>
        <linearGradient id="vol" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".2" />
          <stop offset=".45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".34" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const fib = (ang: number) => `url(#fib${(((Math.round(ang / 10) * 10) % 180) + 180) % 180})`;

function Figura({ vista, cara, series, sel, onSel }: { vista: Vista; cara: string; series: Record<Grupo, number>; sel: Grupo | null; onSel: (g: Grupo) => void }) {
  const ids = [...new Set(vista.musculos.map((m) => m[0]))] as Grupo[];
  return (
    <figure className="figura">
      <svg viewBox="4 2 192 464" role="group" aria-label={`Cuerpo, vista ${cara}`}>
        <g className="silueta" dangerouslySetInnerHTML={{ __html: vista.silueta }} />
        {ids.map((id) => {
          const s = series[id] ?? 0;
          const n = nivelSeries(s);
          const trazos = vista.musculos
            .filter((m) => m[0] === id)
            .map(([, ang, d], i) => (
              <g key={i}>
                <path d={d} className="base" />
                <path d={d} fill={fib(ang)} />
                <path d={d} fill="url(#vol)" />
              </g>
            ));
          const elegir = () => onSel(id);
          return (
            <g
              key={id}
              className={`musc n${n}${sel === id ? ' sel' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={sel === id}
              aria-label={`${NOMBRE_GRUPO[id]}: ${String(s).replace('.', ',')} series, ${NIVELES[n].toLowerCase()}`}
              onClick={elegir}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  elegir();
                }
              }}
            >
              <title>{`${NOMBRE_GRUPO[id]} · ${String(s).replace('.', ',')} series · ${NIVELES[n]}`}</title>
              <g>{trazos}</g>
              <g transform="matrix(-1 0 0 1 200 0)">{trazos}</g>
            </g>
          );
        })}
        <g className="linea" dangerouslySetInnerHTML={{ __html: vista.linea }} />
      </svg>
      <figcaption>{cara === 'frontal' ? 'Frontal' : 'Trasera'}</figcaption>
    </figure>
  );
}

export function BodyMap() {
  const prefs = usePrefs();
  const today = prefs.today();
  const [periodo, setPeriodo] = useState<Periodo>('7');
  const [sel, setSel] = useState<Grupo | null>(null);
  const from = addDays(today, -(Number(periodo) - 1));
  const q = useQuery({ queryKey: ['muscles', from, today], queryFn: () => api.get<Resp>(`/gym/muscles${qs({ from, to: today })}`) });

  return (
    <section className="card cuerpo" aria-label="Cuerpo humano: series por músculo">
      <div className="card-head spread">
        <div>
          <h2 className="card-title">Qué has trabajado</h2>
          <p className="card-subtitle">Series hechas por músculo. Pulsa uno para ver el detalle.</p>
        </div>
        <Segmented
          label="Periodo"
          value={periodo}
          onChange={setPeriodo}
          options={[
            { key: '7', label: '7 días' },
            { key: '30', label: '30 días' },
          ]}
        />
      </div>
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <Skeleton height={420} />
      ) : (
        <div className="cuerpo-grid">
          <Defs />
          <div className="figuras">
            <Figura vista={CUERPO.frente} cara="frontal" series={q.data.series} sel={sel} onSel={setSel} />
            <Figura vista={CUERPO.espalda} cara="trasera" series={q.data.series} sel={sel} onSel={setSel} />
          </div>
          <aside className="cuerpo-lado">
            {sel ? (
              <div className="stack" style={{ gap: 4 }}>
                <span className="xsmall faint">Seleccionado</span>
                <b style={{ fontSize: 22 }}>{NOMBRE_GRUPO[sel]}</b>
                <span className="muted">
                  {String(q.data.series[sel]).replace('.', ',')} series · {NIVELES[nivelSeries(q.data.series[sel])]}
                </span>
              </div>
            ) : (
              <p className="muted small">
                {q.data.sesiones} {q.data.sesiones === 1 ? 'sesión' : 'sesiones'} en {periodo} días.
              </p>
            )}
            <ol className="cuerpo-top">
              {GRUPOS.filter((g) => q.data.series[g] > 0)
                .sort((a, b) => q.data.series[b] - q.data.series[a])
                .slice(0, 6)
                .map((g) => (
                  <li key={g}>
                    <button type="button" onClick={() => setSel(g)} aria-pressed={sel === g}>
                      <span>{NOMBRE_GRUPO[g]}</span>
                      <b>{String(q.data.series[g]).replace('.', ',')}</b>
                    </button>
                  </li>
                ))}
            </ol>
            <p className="escala">
              {NIVELES.map((t, i) => (
                <span key={t}>
                  <i className={i === 0 ? 'm0' : `n${i}`} /> {t}
                </span>
              ))}
            </p>
            {q.data.sinAsignar.length > 0 && (
              <div className="cuerpo-sin">
                <b className="small">Sin asignar</b>
                <p className="xsmall faint">Ejercicios cuyo grupo muscular no se reconoce. Cámbialo en la rutina para que cuente.</p>
                <ul>
                  {q.data.sinAsignar.map((s) => (
                    <li key={s.grupo} className="small">
                      «{s.grupo}»: {s.ejercicios.join(', ')} ({s.series} series)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
