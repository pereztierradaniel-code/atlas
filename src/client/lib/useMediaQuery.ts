// Suscripción reactiva a una media query (matchMedia): se actualiza al cambiar el tamaño de la ventana.

import { useSyncExternalStore } from 'react';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/** PC: ancho de al menos 900 px (por debajo, el Inicio se apila en una columna). */
export const DESKTOP_QUERY = '(min-width: 900px)';
export const useIsDesktop = () => useMediaQuery(DESKTOP_QUERY);

/** PC ancho: desde 1180 px el Inicio usa la rejilla exacta y se puede editar («Personalizar»). */
export const WIDE_QUERY = '(min-width: 1180px)';
export const useIsWide = () => useMediaQuery(WIDE_QUERY);
