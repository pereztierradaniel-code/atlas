// businessOS · adornos de la interfaz: HUD alrededor del núcleo, telemetría de la barra superior, marco de la
// escena y reparto de agentes. Solo dibujo: cada cifra o segmento sale de los datos que ya se piden a la API,
// y nada de aquí captura el ratón (pointer-events: none).
import { memo, type CSSProperties, type RefObject } from 'react';
import type { BusinessAviso, BusinessOficina } from '@shared/business';
import { tonoEstado, type Tono } from './escena';

/** Radio del núcleo en reposo como fracción del alto de pantalla (cámara de BusinessCore): escala 1 del HUD. */
export const RADIO_REPOSO = 0.2472;

const polar = (r: number, grados: number): [number, number] => {
  const a = ((grados - 90) * Math.PI) / 180;
  return [Math.cos(a) * r, Math.sin(a) * r];
};
const arco = (r: number, de: number, a: number) => {
  const [x0, y0] = polar(r, de);
  const [x1, y1] = polar(r, a);
  return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${a - de > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
};
const marcas = (r0: number, r1: number, grados: number[]) =>
  grados
    .map((g) => {
      const [x0, y0] = polar(r0, g);
      const [x1, y1] = polar(r1, g);
      return `M${x0.toFixed(2)},${y0.toFixed(2)}L${x1.toFixed(2)},${y1.toFixed(2)}`;
    })
    .join('');

const FINAS = marcas(110, 112.2, Array.from({ length: 120 }, (_, i) => i * 3).filter((g) => g % 15));
const MEDIAS = marcas(109, 113.4, Array.from({ length: 24 }, (_, i) => i * 15).filter((g) => g % 45));
const GRUESAS = marcas(107, 114.6, Array.from({ length: 8 }, (_, i) => i * 45));
const CRUZ = marcas(130, 137, [0, 90, 180, 270]);
/** Estela de la cabeza de luz: tramos cada vez más encendidos. Va dentro del SVG que gira (sin máscara ni capa propia). */
const ESTELA = Array.from({ length: 12 }, (_, i) => ({ d: arco(116.5, 320 + i * 4, 324 + i * 4), o: 0.02 + (i / 11) ** 1.6 * 0.3 }));
const VISTA = '-140 -140 280 280';

/**
 * Anillos graduados alrededor del núcleo. Lo coloca `onFrame` (posición y escala del núcleo 3D). El anillo
 * segmentado son los agentes reales: un tramo por agente, del color de su estado.
 */
export const HudNucleo = memo(function HudNucleo({ caja, oficinas }: { caja: RefObject<HTMLDivElement | null>; oficinas: BusinessOficina[] }) {
  const tonos = oficinas.flatMap((o) => o.agentes.map((a) => tonoEstado(a.estado)));
  const paso = 360 / Math.max(1, tonos.length);
  const hueco = Math.min(2.4, paso * 0.2);
  return (
    <div className="bos-hud" ref={caja} aria-hidden="true">
      <svg viewBox={VISTA}>
        <circle className="ln" r={110} />
        <path className="tk" d={FINAS} />
        <path className="tk tk-m" d={MEDIAS} />
        <path className="tk tk-g" d={GRUESAS} />
        <path className="tk tk-g" d={CRUZ} />
        {[45, 135, 225, 315].map((g) => (
          <path key={g} className="esq" d={arco(133, g - 9, g + 9)} />
        ))}
        {tonos.map((t, i) => (
          <path key={i} className="ag" data-tono={t} d={arco(121.5, i * paso + hueco / 2, Math.min((i + 1) * paso, 359.9) - hueco / 2)} />
        ))}
      </svg>
      <svg viewBox={VISTA} className="bos-gira" style={{ '--d': '32s' } as CSSProperties}>
        {ESTELA.map((e) => (
          <path key={e.d} className="est" d={e.d} opacity={e.o} />
        ))}
        <path className="arc" d={arco(116.5, 8, 74)} />
        <path className="arc arc-2" d={arco(116.5, 128, 170)} />
        <path className="arc" d={arco(116.5, 214, 316)} />
        <circle className="pt" cx={polar(116.5, 74)[0]} cy={polar(116.5, 74)[1]} r={1.5} />
        <circle className="pt" cx={polar(116.5, 316)[0]} cy={polar(116.5, 316)[1]} r={1.5} />
      </svg>
      <svg viewBox={VISTA} className="bos-gira" data-rev="" style={{ '--d': '130s' } as CSSProperties}>
        <circle className="dts" r={127} />
        <path className="arc arc-2" d={arco(127, 20, 52)} />
        <path className="arc arc-2" d={arco(127, 200, 232)} />
      </svg>
    </div>
  );
});

/** Resumen en vivo en el centro de la barra superior. */
export function Telemetria({ oficinas, avisos, cargado }: { oficinas: BusinessOficina[]; avisos: BusinessAviso[]; cargado: boolean }) {
  const agentes = oficinas.flatMap((o) => o.agentes);
  const trabajando = agentes.filter((a) => a.estado === 'trabajando').length;
  const investigaciones = oficinas.reduce((s, o) => s + o.investigaciones.length, 0);
  const celdas: [string, number, Tono?][] = [
    ['Pisos', oficinas.length],
    ['Agentes', agentes.length],
    ['Trabajando', trabajando, trabajando ? 'ok' : undefined],
    ['En curso', investigaciones],
    ['Por revisar', avisos.length, avisos.length ? 'warn' : undefined],
  ];
  return (
    <div className="bos-tele" role="group" aria-label="Resumen en directo">
      {celdas.map(([nombre, v, tono]) => (
        <div key={nombre} data-tono={tono}>
          <b>{cargado ? v : '—'}</b>
          <span>{nombre}</span>
        </div>
      ))}
    </div>
  );
}

/** Esquinas y reglas graduadas que encuadran la escena entre la columna y la consola. */
export const Marco = memo(function Marco() {
  return (
    <div className="bos-marco" aria-hidden="true">
      <i data-e="ai" />
      <i data-e="ad" />
      <i data-e="bi" />
      <i data-e="bd" />
      <span className="bos-regla" data-l="i" />
      <span className="bos-regla" data-l="d" />
    </div>
  );
});

const ORDEN: [Tono, string][] = [
  ['ok', 'trabajando'],
  ['warn', 'esperando'],
  ['bad', 'con error'],
  ['hi', 'terminado'],
  ['idle', 'libres'],
];

/** Barra partida con cuántos agentes hay en cada estado, y su leyenda. */
export function Reparto({ tonos }: { tonos: Tono[] }) {
  if (!tonos.length) return null;
  const grupos = ORDEN.map(([t, nombre]) => ({ t, nombre, n: tonos.filter((x) => x === t).length })).filter((g) => g.n);
  return (
    <div className="bos-reparto">
      <div className="bos-reparto-b" aria-hidden="true">
        {grupos.map((g) => (
          <i key={g.t} data-tono={g.t} style={{ flexGrow: g.n }} />
        ))}
      </div>
      <div className="bos-reparto-l">
        {grupos.map((g) => (
          <span key={g.t} data-tono={g.t}>
            <b>{g.n}</b> {g.nombre}
          </span>
        ))}
      </div>
    </div>
  );
}
