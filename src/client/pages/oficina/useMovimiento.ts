// Engancha la lógica de `movimiento.ts` al reloj del navegador: mientras alguien anda, avanza en cada fotograma.

import { useEffect, useMemo, useState } from 'react';
import { actualizar, avanzar, enMarcha, type Caminante, type Movimiento } from './movimiento';
import type { Colocado } from './plano';

/** Quien pide «menos movimiento» en su sistema ve a la gente aparecer en su sitio, sin paseos. */
function prefiereQuieto(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Dónde está cada personita ahora mismo (incluidas las que se están yendo del piso). */
export function useMovimiento(colocados: Colocado[]): Caminante[] {
  const [mov, setMov] = useState<Movimiento>(() => actualizar(null, colocados));

  useEffect(() => {
    setMov((previo) => actualizar(previo, colocados, prefiereQuieto()));
  }, [colocados]);

  const activo = enMarcha(mov);
  useEffect(() => {
    if (!activo) return;
    let antes = performance.now();
    let raf = requestAnimationFrame(function paso(ahora) {
      // Tope de 1 s: con pocos fotogramas (ventana en segundo plano) se sigue andando a ritmo real,
      // y al volver de mucho rato fuera nadie cruza la planta de golpe.
      const dt = Math.min(1000, ahora - antes);
      antes = ahora;
      setMov((previo) => avanzar(previo, dt));
      raf = requestAnimationFrame(paso);
    });
    return () => cancelAnimationFrame(raf);
  }, [activo]);

  return useMemo(() => [...mov.values()], [mov]);
}
