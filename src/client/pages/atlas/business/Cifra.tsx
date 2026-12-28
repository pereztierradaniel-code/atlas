// Número que cuenta hasta su valor: desde cero en cada llegada a businessOS (`reinicio`) y desde el
// valor anterior cuando cambia el dato. Escribe en el DOM sin pasar por React en cada fotograma.
import { useLayoutEffect, useRef } from 'react';

const calma = () => typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

export interface CifraProps {
  valor: number;
  formato: (v: number) => string;
  /** Cambia en cada entrada: la cuenta vuelve a empezar desde cero. */
  reinicio: number;
  retraso?: number;
  duracion?: number;
  className?: string;
}

export function Cifra({ valor, formato, reinicio, retraso = 0, duracion = 1100, className }: CifraProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const actual = useRef(0);
  const ultimo = useRef<number | null>(null);
  const fmt = useRef(formato);
  fmt.current = formato;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const desde = ultimo.current !== reinicio ? 0 : actual.current;
    ultimo.current = reinicio;
    if (calma() || desde === valor) {
      actual.current = valor;
      el.textContent = fmt.current(valor);
      return;
    }
    el.textContent = fmt.current(desde);
    const t0 = performance.now() + retraso;
    let raf = 0;
    const paso = (t: number) => {
      const x = Math.min(1, Math.max(0, (t - t0) / duracion));
      const v = desde + (valor - desde) * (1 - (1 - x) ** 4);
      actual.current = v;
      el.textContent = fmt.current(x >= 1 ? valor : v);
      if (x < 1) raf = requestAnimationFrame(paso);
    };
    raf = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(raf);
  }, [valor, reinicio, retraso, duracion]);

  // Sin hijos de React: el texto lo pone solo el efecto (antes de pintar), así React nunca lo pisa.
  return <span ref={ref} className={className} />;
}
