// Planta del piso «Estudio de vídeo». El decorado es fijo; lo que se mueve (quién trabaja, quién te espera,
// la luz de «GRABANDO») sale de la actividad real que manda el servidor.

import type { KeyboardEvent } from 'react';
import { DASHBOARD_NEGOCIOS_URL } from '@shared/business';
import type { FloorActivity } from '@shared/oficina';
import { gesto } from '../gestos';
import { semilla } from '../movimiento';
import { Etiqueta, Persona, TEXTO_ESTADO } from '../Persona';
import { CAPAS } from './decorado';

export interface PlanoEstudioProps {
  numero: number;
  nombre: string;
  actividad: FloorActivity | null;
  elegida?: string | null;
  onElegir?: (id: string) => void;
}

export const URL_VIDEOS = `${DASHBOARD_NEGOCIOS_URL}/#/videos`;

export function PlanoEstudio({ numero, nombre, actividad, elegida = null, onElegir }: PlanoEstudioProps) {
  const equipo = new Map((actividad?.workers ?? []).map((w) => [w.id, w]));
  const grabando = equipo.get('sonido')?.estado === 'trabajando';
  const esperan = [...equipo.values()].some((w) => w.estado === 'ayuda');
  return (
    <svg className={`of-plan ev-plan${grabando ? ' ev-en-marcha' : ''}`} viewBox="-315 -110 750 495" role="group" aria-label={`Planta del piso ${numero}, ${nombre}`}>
      <defs>
        <filter id="ev-luz" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="ev-dif" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
      </defs>
      {CAPAS.map((c, i) => {
        // Decorado: texto fijo de este mismo proyecto, sin nada que venga de fuera.
        if (typeof c === 'string') return <g key={i} aria-hidden="true" dangerouslySetInnerHTML={{ __html: c }} />;
        const w = equipo.get(c.id);
        if (!w) return null;
        return (
          <g key={c.id} className="of-figura" data-worker={c.id} transform={`translate(${c.x.toFixed(1)} ${c.y.toFixed(1)}) scale(1.22)`} onClick={onElegir && (() => onElegir(c.id))}>
            {elegida === c.id && <ellipse className="of-seleccion" cx="0" cy="0.5" rx="13" ry="5.6" />}
            <Persona look={w.aspecto} pose={c.pose} gesto={gesto(w, { pose: c.pose, andando: false, zona: null })} desfase={(semilla(c.id) % 40) / 10} />
          </g>
        );
      })}
      <g className="of-etiquetas">
        {CAPAS.map((c) => {
          const w = typeof c === 'string' ? undefined : equipo.get(c.id);
          if (typeof c === 'string' || !w) return null;
          const pulsar = onElegir && (() => onElegir(c.id));
          return (
            <g
              key={c.id}
              className="of-etiqueta-g"
              transform={`translate(${c.x.toFixed(1)} ${c.y.toFixed(1)}) scale(1.22)`}
              role={pulsar ? 'button' : undefined}
              tabIndex={pulsar ? 0 : undefined}
              aria-label={pulsar ? `${w.puesto}: ${TEXTO_ESTADO[w.estado]}. Ver resumen` : undefined}
              aria-pressed={pulsar ? elegida === c.id : undefined}
              onClick={pulsar}
              onKeyDown={
                pulsar &&
                ((e: KeyboardEvent) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  pulsar();
                })
              }
            >
              <Etiqueta worker={w} pose={c.pose} />
            </g>
          );
        })}
      </g>
      {/* Se aprueba en un solo sitio: el botón lleva a la sección Vídeos, no aprueba nada desde aquí. */}
      <a className={`ev-aprobar${esperan ? ' ev-pendiente' : ''}`} href={URL_VIDEOS} target="_blank" rel="noreferrer" aria-label="Abrir la sección Vídeos del dashboard para aprobar">
        <rect x="-78" y="345" width="156" height="26" rx="13" />
        <text x="0" y="362" textAnchor="middle" fontSize="11">
          {esperan ? 'Tienes algo que aprobar' : 'Abrir Vídeos'}
        </text>
      </a>
    </svg>
  );
}
