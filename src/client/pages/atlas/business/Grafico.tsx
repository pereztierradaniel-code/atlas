// Gráfico de la métrica: relleno degradado con brillo, línea del mes anterior de referencia, punto vivo al
// final y tooltip. Al cambiar de métrica o de negocio, las curvas y la escala se transforman (nunca un salto).
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { MetricaId } from '@shared/business';
import { escalaY, formatoMetrica, infoMetrica, interpolar } from './logicaPaneles';

const MS = 700;
const PAD = { l: 2, r: 10, t: 12, b: 22 };
const calma = () => typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

interface Trazo {
  a: number[];
  b: number[];
  min: number;
  max: number;
}

const fechaCorta = (dia: string | undefined) => {
  if (!dia) return '';
  const d = new Date(`${dia}T12:00:00`);
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');
};

/** Curva suave por los puntos (control en el punto medio, sin pasarse de los valores). */
function curva(ps: [number, number][]): string {
  if (!ps.length) return '';
  let d = `M${ps[0]![0].toFixed(1)},${ps[0]![1].toFixed(1)}`;
  for (let i = 1; i < ps.length; i++) {
    const [x0, y0] = ps[i - 1]!;
    const [x1, y1] = ps[i]!;
    const cx = ((x0 + x1) / 2).toFixed(1);
    d += ` C${cx},${y0.toFixed(1)} ${cx},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

export interface GraficoProps {
  serie: number[];
  anterior: number[];
  dias: string[];
  metrica: MetricaId;
  /** Cambia en cada entrada a businessOS: la línea se vuelve a dibujar desde la izquierda. */
  reinicio: number;
}

export function Grafico({ serie, anterior, dias, metrica, reinicio }: GraficoProps) {
  const id = useId().replace(/:/g, '');
  const caja = useRef<HTMLDivElement>(null);
  const [tam, setTam] = useState({ w: 440, h: 150 });
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el) return;
    const medir = () => setTam({ w: Math.max(120, el.clientWidth), h: Math.max(80, el.clientHeight) });
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Transición: de lo que se ve ahora al destino, también la escala.
  const destino: Trazo = { a: serie, b: anterior, ...escalaY([serie, anterior], metrica) };
  const [visto, setVisto] = useState<Trazo>(destino);
  const vistoRef = useRef(visto);
  vistoRef.current = visto;
  const claveDestino = `${metrica}|${serie.join(',')}|${anterior.join(',')}`;
  useEffect(() => {
    const desde = vistoRef.current;
    const hacia: Trazo = { a: serie, b: anterior, ...escalaY([serie, anterior], metrica) };
    if (calma() || desde.a.length !== hacia.a.length) {
      setVisto(hacia);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const paso = (t: number) => {
      const x = Math.min(1, (t - t0) / MS);
      const e = 1 - (1 - x) ** 3;
      setVisto({
        a: interpolar(desde.a, hacia.a, e),
        b: interpolar(desde.b, hacia.b, e),
        min: desde.min + (hacia.min - desde.min) * e,
        max: desde.max + (hacia.max - desde.max) * e,
      });
      if (x < 1) raf = requestAnimationFrame(paso);
    };
    raf = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(raf);
    // claveDestino resume serie, anterior y métrica.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveDestino]);

  const { w: W, h: H } = tam;
  const n = Math.max(2, visto.a.length);
  const X = (i: number) => PAD.l + (i / (n - 1)) * (W - PAD.l - PAD.r);
  const Y = (v: number) => PAD.t + (1 - (v - visto.min) / (visto.max - visto.min || 1)) * (H - PAD.t - PAD.b);
  const pa = visto.a.map((v, i) => [X(i), Y(v)] as [number, number]);
  const pb = visto.b.map((v, i) => [X(i), Y(v)] as [number, number]);
  const linea = curva(pa);
  const area = pa.length ? `${linea} L${X(pa.length - 1).toFixed(1)},${H - PAD.b} L${X(0).toFixed(1)},${H - PAD.b} Z` : '';
  const fin = pa[pa.length - 1];

  // Tooltip con cruceta: el día bajo el puntero.
  const [sobre, setSobre] = useState<number | null>(null);
  const mover = (e: RPointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    setSobre(Math.max(0, Math.min(serie.length - 1, Math.round(((x - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1)))));
  };
  const info = infoMetrica(metrica);
  const ps = sobre !== null ? pa[sobre] : undefined;
  const ref = sobre !== null ? anterior[sobre] : undefined;

  return (
    <div className="bos-graf" ref={caja}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} onPointerMove={mover} onPointerLeave={() => setSobre(null)} role="img" aria-label={`${info.nombre} de los últimos 30 días`}>
        <defs>
          <linearGradient id={`${id}-a`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" className="bos-graf-s0" />
            <stop offset="0.55" className="bos-graf-s1" />
            <stop offset="1" className="bos-graf-s2" />
          </linearGradient>
          <linearGradient id={`${id}-l`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" className="bos-graf-l0" />
            <stop offset="1" className="bos-graf-l1" />
          </linearGradient>
          <filter id={`${id}-g`} x="-10%" y="-40%" width="120%" height="180%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => {
          const y = PAD.t + f * (H - PAD.t - PAD.b);
          return <line key={f} className="bos-graf-rej" x1={0} x2={W} y1={y} y2={y} />;
        })}
        {Array.from({ length: Math.floor((n - 1) / 7) }, (_, k) => X(n - 1 - (k + 1) * 7)).map((x) => (
          <line key={x} className="bos-graf-sem" x1={x} x2={x} y1={PAD.t} y2={H - PAD.b} />
        ))}
        <path className="bos-graf-dia" d={pa.map((q) => `M${q[0].toFixed(1)},${H - PAD.b}v3`).join('')} />
        {fin && <line className="bos-graf-guia" x1={0} x2={W} y1={fin[1]} y2={fin[1]} />}
        <line className="bos-graf-base" x1={0} x2={W} y1={H - PAD.b} y2={H - PAD.b} />
        <path className="bos-graf-ant" d={curva(pb)} />
        <path key={`ar${reinicio}`} className="bos-graf-area" d={area} fill={`url(#${id}-a)`} />
        <path className="bos-graf-halo" d={linea} filter={`url(#${id}-g)`} />
        <path key={`ln${reinicio}`} className="bos-graf-linea" d={linea} stroke={`url(#${id}-l)`} pathLength={1} />
        {fin && (
          <g key={`fin${reinicio}`} className="bos-graf-fin" transform={`translate(${fin[0].toFixed(1)},${fin[1].toFixed(1)})`}>
            <circle className="bos-graf-onda" r={5} />
            <circle className="bos-graf-punto" r={3.4} />
          </g>
        )}
        {ps && (
          <g className="bos-graf-cruz">
            <line x1={ps[0]} x2={ps[0]} y1={PAD.t} y2={H - PAD.b} />
            <circle cx={ps[0]} cy={ps[1]} r={4} />
          </g>
        )}
        {[0, 0.5].map((f) => (
          <text key={f} className="bos-graf-y" x={X(0) + 2} y={PAD.t + f * (H - PAD.t - PAD.b) - 3}>
            {formatoMetrica(visto.max - f * (visto.max - visto.min), metrica)}
          </text>
        ))}
        {[0, Math.floor((n - 1) / 2), n - 1].map((i, k) => (
          <text key={k} className="bos-graf-eje" x={X(i)} y={H - 6} textAnchor={k === 0 ? 'start' : k === 1 ? 'middle' : 'end'}>
            {fechaCorta(dias[i])}
          </text>
        ))}
      </svg>
      {ps && sobre !== null && (
        <div className="bos-graf-tt" style={{ left: `${(ps[0] / W) * 100}%`, top: `${(ps[1] / H) * 100}%` }} data-lado={ps[0] > W * 0.7 ? 'izq' : undefined}>
          <span>{fechaCorta(dias[sobre])}</span>
          <b>
            {formatoMetrica(serie[sobre] ?? 0, metrica)} <small>{info.unidad}</small>
          </b>
          {ref !== undefined && (
            <em>
              <i aria-hidden="true" />
              mes anterior · {formatoMetrica(ref, metrica)}
            </em>
          )}
        </div>
      )}
    </div>
  );
}
