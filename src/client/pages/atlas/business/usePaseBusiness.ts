// businessOS · paso de página Atlas ⇄ businessOS: arrastre desde el borde, dos dedos en el panel táctil,
// Ctrl+← / Ctrl+→ y botón. El progreso (0 = Atlas, 1 = businessOS) va en la variable CSS --bp del contenedor,
// sin pasar por React en cada fotograma; React solo se entera cuando cambia la vista.
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import { avanzarRueda, progresoArrastre, soltarPase } from './escena';

export type VistaPase = 'atlas' | 'pase' | 'business';

const editable = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el?.closest?.('input, textarea, select, [contenteditable="true"], .xterm, iframe');
};

export function usePaseBusiness(rootRef: RefObject<HTMLElement | null>, hazRef: RefObject<HTMLElement | null>) {
  const [vista, setVista] = useState<VistaPase>('atlas');
  /** Sube cada vez que se empieza a entrar: la esfera se vuelve a ensamblar. */
  const [entrada, setEntrada] = useState(0);
  const vistaRef = useRef<VistaPase>('atlas');
  const p = useRef(0);
  const anim = useRef(0);
  const calm = useRef(false);

  useEffect(() => {
    calm.current = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  }, []);

  const poner = useCallback(
    (v: number) => {
      p.current = Math.max(0, Math.min(1, v));
      rootRef.current?.style.setProperty('--bp', p.current.toFixed(4));
      const nv: VistaPase = p.current <= 0.001 ? 'atlas' : p.current >= 0.999 ? 'business' : 'pase';
      if (nv !== vistaRef.current) {
        if (vistaRef.current === 'atlas') setEntrada((n) => n + 1);
        vistaRef.current = nv;
        setVista(nv);
      }
    },
    [rootRef],
  );

  const haz = useCallback(
    (x: number | null) => {
      const h = hazRef.current;
      if (!h) return;
      if (x === null) h.removeAttribute('data-on');
      else {
        h.setAttribute('data-on', '');
        h.style.transform = `translateX(${x}px)`;
      }
    },
    [hazRef],
  );

  const animar = useCallback(
    (to: 0 | 1, ms = 640) => {
      cancelAnimationFrame(anim.current);
      const from = p.current;
      if (calm.current || from === to) {
        poner(to);
        haz(null);
        return;
      }
      const t0 = performance.now();
      const dur = ms * Math.max(0.35, Math.abs(to - from));
      const ease = (x: number) => 1 - Math.pow(1 - x, 4);
      const step = (now: number) => {
        const x = Math.min(1, (now - t0) / dur);
        poner(from + (to - from) * ease(x));
        if (x < 1) anim.current = requestAnimationFrame(step);
        else haz(null);
      };
      anim.current = requestAnimationFrame(step);
    },
    [poner, haz],
  );

  const entrar = useCallback(() => animar(1), [animar]);
  const salir = useCallback(() => animar(0), [animar]);

  /** Arrastre con el dedo o el ratón desde un asa. */
  const arrastre = useCallback(
    (entrando: boolean) => (e: RPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      cancelAnimationFrame(anim.current);
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      const x0 = e.clientX;
      const base = p.current;
      const desde: 0 | 1 = entrando ? 0 : 1;
      let lastX = x0;
      let lastT = performance.now();
      let vel = 0;
      rootRef.current?.setAttribute('data-arrastre', '');
      haz(x0);
      const move = (ev: PointerEvent) => {
        const now = performance.now();
        const dtt = Math.max(1, now - lastT);
        vel = vel * 0.6 + (((ev.clientX - lastX) / window.innerWidth) * 1000 * 0.4) / dtt;
        lastX = ev.clientX;
        lastT = now;
        poner(progresoArrastre({ x0, x: ev.clientX, ancho: window.innerWidth, entrando, base }));
        haz(ev.clientX);
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        rootRef.current?.removeAttribute('data-arrastre');
        // Un toque sin arrastrar en el asa de entrada también entra.
        const toque = Math.abs(lastX - x0) < 6;
        animar(toque ? (entrando ? 1 : 0) : soltarPase(p.current, vel, desde), 560);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    },
    [animar, haz, poner, rootRef],
  );

  // Dos dedos en el panel táctil (rueda horizontal) y atajos de teclado.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let fin = 0;
    let desde: 0 | 1 = 0;
    let activo = false;
    let ultimo = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.3 || editable(e.target)) return;
      if ((e.target as HTMLElement | null)?.closest?.('.at-glass-layer')) return;
      e.preventDefault();
      if (!activo) {
        activo = true;
        desde = p.current > 0.5 ? 1 : 0;
        cancelAnimationFrame(anim.current);
      }
      ultimo = e.deltaX;
      const px = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;
      poner(avanzarRueda(p.current, px, window.innerWidth));
      haz(p.current * window.innerWidth * 0.5);
      clearTimeout(fin);
      fin = window.setTimeout(() => {
        activo = false;
        // El último empujón cuenta como lanzamiento: deltaX negativo = hacia businessOS.
        const vel = Math.abs(ultimo) > 25 ? -Math.sign(ultimo) : 0;
        // Un roce corto (menos del 8 % del camino) no cambia de pantalla.
        animar(Math.abs(p.current - desde) < 0.08 ? desde : soltarPase(p.current, vel, desde), 480);
      }, 140);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || editable(e.target)) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        animar(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        animar(0);
      }
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(fin);
      root.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(anim.current);
    };
  }, [animar, haz, poner, rootRef]);

  return { vista, entrada, entrar, salir, arrastreEntrar: arrastre(true), arrastreSalir: arrastre(false) };
}
