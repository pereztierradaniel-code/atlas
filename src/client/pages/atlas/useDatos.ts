import { useEffect, useState } from 'react';
import type { AtlasSaldo } from '@shared/atlas';
import type { SistemaEstado } from '@shared/sistema';

const REFRESCO_MS = 5 * 60_000;

/** Lee un JSON al abrir y cada `cada` ms (5 minutos); con `soloVisible`, no pregunta con la pantalla oculta. undefined = aún cargando; «error» = no hay forma de leerlo. Si falla después, se queda lo último. */
function useDatos<T>(url: string, cada = REFRESCO_MS, soloVisible = false): T | undefined | 'error' {
  const [datos, setDatos] = useState<T | 'error'>();
  useEffect(() => {
    let vivo = true;
    const fallo = () => vivo && setDatos((d) => (d === undefined ? 'error' : d));
    const leer = async () => {
      if (soloVisible && document.hidden) return;
      try {
        const r = await fetch(url);
        if (!r.ok) return void fallo();
        const d = (await r.json()) as T;
        if (vivo) setDatos(d);
      } catch {
        fallo();
      }
    };
    void leer();
    const t = setInterval(() => void leer(), cada);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [url, cada, soloVisible]);
  return datos;
}

/** Notas y enlaces reales del segundo cerebro. */
export const useBrainStats = () => useDatos<{ notes: number; links: number }>('/api/vault/stats');

/** Saldo real; null si no hay ninguna cuenta. */
export const useSaldo = () => useDatos<AtlasSaldo | null>('/api/atlas/saldo');

/** Rendimiento del portátil, cada 5 segundos mientras se ve la pantalla. */
export const useSistema = () => useDatos<SistemaEstado>('/api/sistema', 5000, true);
