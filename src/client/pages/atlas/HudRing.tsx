import { useId } from 'react';

/** Marcas del anillo exterior: 120 cortas y, cada 5, una larga (más clara). */
function ticks(r: number, every: number, short: number, long: number): { minor: string; major: string } {
  let minor = '';
  let major = '';
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    const big = i % every === 0;
    const l = big ? long : short;
    const seg = `M${(Math.cos(a) * r).toFixed(1)} ${(Math.sin(a) * r).toFixed(1)}L${(Math.cos(a) * (r - l)).toFixed(1)} ${(Math.sin(a) * (r - l)).toFixed(1)}`;
    if (big) major += seg;
    else minor += seg;
  }
  return { minor, major };
}
const TICKS = ticks(410, 5, 5, 12);

export interface HudLabel {
  label: string;
  value: string;
}

/**
 * Anillos HUD alrededor del cerebro: marcas, arcos, base holográfica con cono y 4 etiquetas con línea guía.
 * Coordenadas en px sobre 1920×1080 respecto al centro del núcleo (DISENO.md, punto 1); los colores salen de las variables del tema
 * y la velocidad de los anillos sube con `data-state` (atlas.css).
 */
export function HudRing({ notes, links, nodes, conns }: { notes: HudLabel; links: HudLabel; nodes: HudLabel; conns: HudLabel }) {
  const cone = `at-cone-${useId().replace(/:/g, '')}`;
  return (
    <svg className="at-hud" viewBox="-420 -420 840 840" aria-hidden="true">
      <defs>
        <linearGradient id={cone} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" className="cone-stop" stopOpacity="0.16" />
          <stop offset="1" className="cone-stop" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points="-210,262 210,262 150,40 -150,40" fill={`url(#${cone})`} />
      <ellipse className="ln ln-strong" cx="0" cy="262" rx="210" ry="30" />
      <ellipse className="ln" cx="0" cy="262" rx="150" ry="21" />
      <ellipse className="ln" cx="0" cy="262" rx="250" ry="36" strokeDasharray="2 8" />

      <g className="at-spin" style={{ ['--d' as string]: '140s' }}>
        <circle className="ln" r="410" />
        <path className="ln" d={TICKS.minor} />
        <path className="ln ln-tick" d={TICKS.major} />
      </g>
      <circle className="ln" r="384" strokeDasharray="2 10" />
      <g className="at-spin rev" style={{ ['--d' as string]: '48s' }}>
        <circle className="arc" r="418" strokeWidth="2.5" strokeDasharray="150 725.4" />
      </g>
      <g className="at-spin" style={{ ['--d' as string]: '30s' }}>
        <circle className="arc2" r="368" strokeWidth="1.5" strokeDasharray="90 1066" />
      </g>
      <g className="at-spin rev" style={{ ['--d' as string]: '70s' }}>
        <circle className="ln ln-dots" r="396" strokeWidth="5" strokeDasharray="1 40.5" />
      </g>
      <text x="0" y="-388" fontSize="10" textAnchor="middle">000</text>
      <text x="392" y="4" fontSize="10" textAnchor="middle">090</text>
      <text x="-392" y="4" fontSize="10" textAnchor="middle">270</text>

      <g>
        <text className="k" x="-540" y="-318">{notes.label}</text>
        <text className="v" x="-540" y="-288">{notes.value}</text>
        <path className="lead" d="M-540 -276H-420L-212 -118" />
        <circle className="dot" cx="-212" cy="-118" r="3.5" />
      </g>
      <g textAnchor="end">
        <text className="k" x="510" y="-318">{links.label}</text>
        <text className="v" x="510" y="-288">{links.value}</text>
        <path className="lead" d="M510 -276H400L196 -128" />
        <circle className="dot" cx="196" cy="-128" r="3.5" />
      </g>
      <g>
        <text className="k" x="-540" y="252">{nodes.label}</text>
        <text className="v" x="-540" y="282">{nodes.value}</text>
        <path className="lead" d="M-540 294H-430L-236 96" />
        <circle className="dot" cx="-236" cy="96" r="3.5" />
      </g>
      <g textAnchor="end">
        <text className="k" x="510" y="252">{conns.label}</text>
        <text className="v" x="510" y="282">{conns.value}</text>
        <path className="lead" d="M510 294H410L228 104" />
        <circle className="dot" cx="228" cy="104" r="3.5" />
      </g>
    </svg>
  );
}
