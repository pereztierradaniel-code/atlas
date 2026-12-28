// businessOS · datos de la API (paso 1). Solo se piden mientras businessOS está a la vista.
import { useEffect, useState } from 'react';
import type { BusinessDashboard, BusinessOficinas, BusinessResumen } from '@shared/business';

export interface DatosBusiness<T> {
  datos: T | null;
  error: string | null;
}

/** Pide `url` al activarse y cada `cadaMs` mientras siga activo. Conserva lo último bueno si falla. */
export function useApiBusiness<T>(url: string, activo: boolean, cadaMs = 10_000): DatosBusiness<T> {
  const [estado, setEstado] = useState<DatosBusiness<T>>({ datos: null, error: null });
  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    const ctrl = new AbortController();
    const pedir = async () => {
      try {
        const r = await fetch(url, { signal: ctrl.signal, headers: { 'X-Personal-OS': '1' } });
        if (!r.ok) throw new Error(r.status === 401 ? 'Inicia sesión en Personal OS' : `Error ${r.status}`);
        const datos = (await r.json()) as T;
        if (vivo) setEstado({ datos, error: null });
      } catch (e) {
        if (vivo && !ctrl.signal.aborted) setEstado((s) => ({ datos: s.datos, error: (e as Error).message || 'Sin conexión' }));
      }
    };
    void pedir();
    const id = window.setInterval(() => void pedir(), cadaMs);
    return () => {
      vivo = false;
      ctrl.abort();
      clearInterval(id);
    };
  }, [url, activo, cadaMs]);
  return estado;
}

export const useOficinasBusiness = (activo: boolean) => useApiBusiness<BusinessOficinas>('/api/business/oficinas', activo);
export const useResumenBusiness = (activo: boolean) => useApiBusiness<BusinessResumen>('/api/business/resumen', activo, 60_000);
/** Solo mientras la ventana del Dashboard está abierta: así se ve en cuanto se enciende. */
export const useDashboardNegocios = (activo: boolean) => useApiBusiness<BusinessDashboard>('/api/business/dashboard', activo, 4_000);

/** Quita un informe de «Requiere tu atención». */
export async function marcarInformeLeido(piso: string, id: string): Promise<boolean> {
  try {
    const r = await fetch('/api/business/informes/leido', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Personal-OS': '1' },
      body: JSON.stringify({ piso, id }),
    });
    return r.ok;
  } catch {
    return false;
  }
}
