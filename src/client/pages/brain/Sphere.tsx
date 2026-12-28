// Cerebro como esfera de nodos que gira (rediseño 2026-12, entrega C; desde fuente/cerebro.js).
// Nodos = notas reales de la bóveda, color por carpeta raíz, las más enlazadas más grandes, líneas finas
// por enlace. Arrastrar gira, la rueda acerca, pasar por encima da el título y pulsar abre la nota.
// Canvas a 30 fps como mucho; quieto con «Reducir efectos» o movimiento reducido y parado con la pestaña oculta.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { GraphNote } from './graph';
import { topFolder } from './graph';

const PALETA = ['#4da3ff', '#a879ff', '#ffa94d', '#3ddc97', '#ff6fb0', '#5fd4e6', '#f0d264', '#9bb0d6'];
const FIJOS: Record<string, string> = { sistema: '#4da3ff', personal: '#a879ff', empresa: '#ffa94d', memoria: '#3ddc97', proyectos: '#ff6fb0' };

export function colorCarpeta(top: string, orden: string[]): string {
  return FIJOS[top.toLowerCase()] ?? PALETA[Math.max(0, orden.indexOf(top)) % PALETA.length]!;
}

type Nodo = { path: string; title: string; top: string; color: string; p: [number, number, number]; grado: number; hub: boolean };

function semilla(s: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  let x = (h >>> 0) || 1;
  return () => ((x = (x * 16807) % 2147483647) / 2147483647);
}

/** Posiciones estables: cada carpeta raíz tiene un centro en la esfera y sus notas se reparten cerca. */
function construir(notes: GraphNote[], tops: string[]) {
  const r = semilla(`${notes.length}`);
  const centros = tops.map((_, i) => {
    const y = 1 - (2 * (i + 0.5)) / Math.max(1, tops.length);
    const k = Math.sqrt(1 - y * y);
    const t = i * 2.39996;
    return [Math.cos(t) * k, y, Math.sin(t) * k] as [number, number, number];
  });
  const idx = new Map(notes.map((n, i) => [n.path, i]));
  const grado = new Array(notes.length).fill(0) as number[];
  const aristas: [number, number][] = [];
  notes.forEach((n, i) => {
    for (const l of n.links) {
      const j = idx.get(l);
      if (j === undefined || j === i) continue;
      aristas.push([i, j]);
      grado[i]!++;
      grado[j]!++;
    }
  });
  const umbral = [...grado].sort((a, b) => b - a)[Math.min(grado.length - 1, Math.max(4, Math.round(notes.length * 0.03)))] ?? 0;
  const nodos: Nodo[] = notes.map((n, i) => {
    const top = topFolder(n.folder);
    const c = centros[Math.max(0, tops.indexOf(top))] ?? [0, 1, 0];
    const rr = semilla(n.path);
    let p: [number, number, number] = [c[0] + (rr() - 0.5) * 1.1, c[1] + (rr() - 0.5) * 1.1, c[2] + (rr() - 0.5) * 1.1];
    const dentro = rr() < 0.22 ? 0.5 + rr() * 0.45 : 1;
    const m = Math.hypot(...p) || 1;
    p = [(p[0] / m) * dentro, (p[1] / m) * dentro, (p[2] / m) * dentro];
    void r;
    return { path: n.path, title: n.title, top, color: colorCarpeta(top, tops), p, grado: grado[i]!, hub: grado[i]! >= umbral && grado[i]! > 2 };
  });
  return { nodos, aristas };
}

const sprites = new Map<string, HTMLCanvasElement>();
function sprite(col: string) {
  let c = sprites.get(col);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.12, col);
  g.addColorStop(0.3, `${col}aa`);
  g.addColorStop(0.5, `${col}22`);
  g.addColorStop(1, `${col}00`);
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  sprites.set(col, c);
  return c;
}

const quieto = () => document.documentElement.classList.contains('calma') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Sphere({
  notes,
  tops,
  selected,
  focusFolder,
  query,
  pulsos,
  onSelect,
}: {
  notes: GraphNote[];
  tops: string[];
  selected: string | null;
  focusFolder: string | null;
  query: string;
  /** Rutas cambiadas hace poco (anillo que se expande). */
  pulsos: { path: string; t: number }[];
  onSelect: (path: string) => void;
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  const { nodos, aristas } = useMemo(() => construir(notes, tops), [notes, tops]);
  const [tip, setTip] = useState<{ x: number; y: number; n: Nodo } | null>(null);
  const estado = useRef({ rx: -0.25, ry: 0, zoom: 1, hov: -1, proy: [] as [number, number, number, number][], arr: null as null | { x: number; y: number; rx: number; ry: number; mov: number } });
  const props = useRef({ selected, focusFolder, query, pulsos, onSelect });
  props.current = { selected, focusFolder, query, pulsos, onSelect };

  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const x = c.getContext('2d');
    if (!x) return;
    let W = 0;
    let H = 0;
    let raf = 0;
    let ult = 0;
    const st = estado.current;
    const medir = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = c.clientWidth;
      H = c.clientHeight;
      c.width = W * dpr;
      c.height = H * dpr;
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const dibuja = () => {
      const { selected: selPath, focusFolder: foco, query: q, pulsos: pul } = props.current;
      const sel = selPath ? nodos.findIndex((n) => n.path === selPath) : -1;
      const ql = q.trim().toLowerCase();
      const R = Math.min(W, H) * 0.46 * st.zoom;
      const cx = W / 2;
      const cy = H / 2;
      const sy = Math.sin(st.ry);
      const cyy = Math.cos(st.ry);
      const sx = Math.sin(st.rx);
      const cxx = Math.cos(st.rx);
      x.clearRect(0, 0, W, H);
      x.globalCompositeOperation = 'lighter';
      st.proy = nodos.map((n) => {
        const [a, b, cc] = n.p;
        const a2 = a * cyy + cc * sy;
        const c2 = -a * sy + cc * cyy;
        const b2 = b * cxx - c2 * sx;
        const c3 = b * sx + c2 * cxx;
        const f = 1 / (1.9 - c3 * 0.55);
        return [cx + a2 * R * f * 1.72, cy + b2 * R * f * 1.72, c3, 0];
      });
      const vis = (i: number) => (foco === null || nodos[i]!.top === foco) && (!ql || nodos[i]!.title.toLowerCase().includes(ql));
      x.lineWidth = 0.6;
      for (const [a, b] of aristas) {
        const pa = st.proy[a]!;
        const pb = st.proy[b]!;
        const on = sel >= 0 && (a === sel || b === sel);
        const d = (pa[2] + pb[2]) / 2;
        const al = on ? 0.8 : (vis(a) && vis(b) ? 0.08 + (0.2 * (d + 1)) / 2 : 0.02) * (sel >= 0 ? 0.55 : 1);
        x.strokeStyle = nodos[a]!.color + Math.round(al * 255).toString(16).padStart(2, '0');
        x.beginPath();
        x.moveTo(pa[0], pa[1]);
        x.lineTo(pb[0], pb[1]);
        x.stroke();
      }
      nodos.forEach((n, i) => {
        const p = st.proy[i]!;
        const d = (p[2] + 1) / 2;
        const base = n.hub ? 7 : 1.6 + Math.min(2.6, n.grado * 0.3);
        const s = base * (0.65 + d * 0.6) * st.zoom * (i === sel || i === st.hov ? 1.6 : 1);
        p[3] = s;
        x.globalAlpha = vis(i) ? 0.45 + d * 0.55 : 0.07;
        const g = s * (n.hub ? 3.2 : 2.6);
        x.drawImage(sprite(n.color), p[0] - g, p[1] - g, g * 2, g * 2);
      });
      x.globalAlpha = 1;
      const ahora = performance.now();
      for (const pu of pul) {
        const i = nodos.findIndex((n) => n.path === pu.path);
        const k = (ahora - pu.t) / 1600;
        if (i < 0 || k < 0 || k >= 1) continue;
        const p = st.proy[i]!;
        x.strokeStyle = `rgba(255,255,255,${1 - k})`;
        x.lineWidth = 2;
        x.beginPath();
        x.arc(p[0], p[1], 6 + k * 40, 0, 6.283);
        x.stroke();
      }
      x.globalCompositeOperation = 'source-over';
      if (sel >= 0) {
        const p = st.proy[sel]!;
        x.strokeStyle = '#fff';
        x.lineWidth = 1.5;
        x.beginPath();
        x.arc(p[0], p[1], p[3] + 5, 0, 6.283);
        x.stroke();
      }
    };
    const paso = (t: number) => {
      raf = requestAnimationFrame(paso);
      if (document.hidden || t - ult < 33) return; // 30 fps como mucho; nada con la pestaña oculta
      const dt = Math.min(0.1, (t - ult) / 1000);
      ult = t;
      if (!quieto() && !st.arr && !props.current.selected && st.hov < 0) st.ry += dt * 0.09;
      dibuja();
    };
    medir();
    dibuja();
    raf = requestAnimationFrame(paso);
    const ro = new ResizeObserver(() => (medir(), dibuja()));
    ro.observe(c);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [nodos, aristas]);

  const cerca = (e: { clientX: number; clientY: number }) => {
    const c = cv.current!;
    const b = c.getBoundingClientRect();
    const mx = e.clientX - b.left;
    const my = e.clientY - b.top;
    let m = 14;
    let k = -1;
    estado.current.proy.forEach((p, i) => {
      const d = Math.hypot(p[0] - mx, p[1] - my) - p[3];
      if (d < m) {
        m = d;
        k = i;
      }
    });
    return { k, mx, my };
  };

  return (
    <div className="esfera">
      <canvas
        ref={cv}
        role="img"
        aria-label={`Mapa de ${nodos.length} notas y ${aristas.length} enlaces de la bóveda. Arrastra para girar; pulsa una nota para abrirla.`}
        onPointerDown={(e) => {
          const st = estado.current;
          st.arr = { x: e.clientX, y: e.clientY, rx: st.rx, ry: st.ry, mov: 0 };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const st = estado.current;
          if (st.arr) {
            const dx = e.clientX - st.arr.x;
            const dy = e.clientY - st.arr.y;
            st.arr.mov = Math.max(st.arr.mov, Math.abs(dx) + Math.abs(dy));
            st.ry = st.arr.ry + dx * 0.006;
            st.rx = Math.max(-1.2, Math.min(1.2, st.arr.rx + dy * 0.006));
            return;
          }
          const { k, mx, my } = cerca(e);
          st.hov = k;
          e.currentTarget.style.cursor = k >= 0 ? 'pointer' : 'grab';
          setTip(k >= 0 ? { x: mx, y: my, n: nodos[k]! } : null);
        }}
        onPointerUp={(e) => {
          const st = estado.current;
          const fue = st.arr && st.arr.mov > 4;
          st.arr = null;
          if (!fue) {
            const { k } = cerca(e);
            if (k >= 0) props.current.onSelect(nodos[k]!.path);
          }
        }}
        onPointerLeave={() => {
          estado.current.hov = -1;
          setTip(null);
        }}
        onWheel={(e) => {
          const st = estado.current;
          st.zoom = Math.max(0.7, Math.min(1.8, st.zoom * (e.deltaY < 0 ? 1.08 : 0.93)));
        }}
      />
      {tip && (
        <div className="esfera-tip" style={{ left: tip.x + 14, top: tip.y + 10 }}>
          <b>{tip.n.title}</b>
          <span>
            {tip.n.top || 'raíz'} · {tip.n.grado} enlaces
          </span>
        </div>
      )}
      <p className="esfera-ayuda">Arrastra para girar · rueda para acercar · pulsa una nota para abrirla</p>
    </div>
  );
}
