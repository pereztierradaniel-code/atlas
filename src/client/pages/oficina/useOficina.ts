import { useEffect, useState } from 'react';
import type { OfficeState } from '@shared/oficina';

/**
 * Estado de la oficina en vivo (SSE). Devuelve null mientras no hay conexión o si no hay servidor
 * (página de vista previa): la pantalla enseña entonces las escenas de ejemplo.
 */
export function useOficina(url = '/api/oficina/stream'): OfficeState | null {
  const [state, setState] = useState<OfficeState | null>(null);
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(url);
    es.addEventListener('state', (e) => {
      try {
        setState(JSON.parse((e as MessageEvent<string>).data) as OfficeState);
      } catch {
        /* estado corrupto: se conserva el anterior */
      }
    });
    return () => es.close();
  }, [url]);
  return state;
}
