// Datos de las redes de terminales: se cargan con un GET y cada cambio (mover un nodo, una línea nueva…)
// se aplica al momento en pantalla y se guarda en el servidor un instante después (guardadoRedes.ts junta
// los cambios seguidos y los manda en orden). Si el servidor rechaza un guardado, se avisa y se vuelve a
// cargar lo real, sin pisar las redes que tengan cambios todavía sin guardar.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { NodoRed, PlantillaRed, RedTerminales } from '@shared/redes';
import { GuardadoAgrupado } from './guardadoRedes';
import { ErrorApi, pedir } from './useTerminales';

const ESPERA_GUARDADO_MS = 350;
const enc = encodeURIComponent;
const rutaRed = (id: string) => `/api/terminales/redes/${enc(id)}`;
const cuerpoRed = (r: RedTerminales) => ({ nombre: r.nombre, nodos: r.nodos, lineas: r.lineas });

export type CambioRed = Partial<Pick<RedTerminales, 'nombre' | 'nodos' | 'lineas'>>;

export interface UsoRedes {
  redes: RedTerminales[];
  plantillas: PlantillaRed[];
  cargado: boolean;
  error: string | null;
  recargar: () => void;
  crear: (datos: { nombre?: string; capas?: number[]; plantillaId?: string }) => Promise<RedTerminales>;
  /** Cambia una red en pantalla y la guarda en el servidor (agrupado). */
  cambiar: (id: string, fn: (red: RedTerminales) => CambioRed | null) => void;
  borrar: (id: string) => Promise<void>;
  guardarPlantilla: (redId: string, nombre: string) => Promise<PlantillaRed>;
  borrarPlantilla: (id: string) => Promise<void>;
}

export function useRedes(avisar: (msg: string) => void): UsoRedes {
  const [redes, setRedes] = useState<RedTerminales[]>([]);
  const [plantillas, setPlantillas] = useState<PlantillaRed[]>([]);
  const [cargado, setCargado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  /** La lista más reciente, siempre al día (el estado de React tarda un render en verse). */
  const actuales = useRef<RedTerminales[]>([]);
  const borrando = useRef(new Set<string>());
  const avisarRef = useRef(avisar);
  avisarRef.current = avisar;

  const poner = useCallback((lista: RedTerminales[]) => {
    actuales.current = lista;
    setRedes(lista);
  }, []);
  const recargar = useCallback(() => setVuelta((v) => v + 1), []);

  const [guardado] = useState(
    () =>
      new GuardadoAgrupado(
        async (id) => {
          const red = actuales.current.find((r) => r.id === id);
          if (red) await pedir('PUT', rutaRed(id), cuerpoRed(red));
        },
        ESPERA_GUARDADO_MS,
        (id, e) => {
          // Una red que se está borrando ya no existe en el servidor: su guardado tardío no es un error.
          if (borrando.current.has(id) && e instanceof ErrorApi && e.status === 404) return;
          avisarRef.current(`No se pudo guardar la red: ${e.message}`);
          recargar();
        },
      ),
  );

  useEffect(() => {
    let vivo = true;
    pedir<{ redes: RedTerminales[]; plantillas: PlantillaRed[] }>('GET', '/api/terminales/redes')
      .then((r) => {
        if (!vivo) return;
        // Lo que diga el servidor de una red con cambios sin guardar (o guardándose) está atrasado: se
        // conserva la versión de pantalla, que es la que acabará en el servidor.
        const locales = new Map(actuales.current.map((x) => [x.id, x]));
        poner(r.redes.map((srv) => (guardado.pendiente(srv.id) ? locales.get(srv.id) ?? srv : srv)));
        setPlantillas(r.plantillas);
        setCargado(true);
        setError(null);
      })
      .catch((e: Error) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
  }, [vuelta, guardado, poner]);

  // Al cerrar la ventana o salir de la pantalla, lo que quede por guardar se envía ya. `keepalive` deja
  // que la petición termine aunque la página desaparezca.
  useEffect(() => {
    const enviarPendiente = () => {
      for (const id of guardado.idsEsperando()) {
        const red = actuales.current.find((r) => r.id === id);
        if (!red) continue;
        void fetch(rutaRed(id), { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Personal-OS': '1' }, body: JSON.stringify(cuerpoRed(red)) }).catch(() => {});
      }
      guardado.parar();
    };
    window.addEventListener('pagehide', enviarPendiente);
    return () => {
      window.removeEventListener('pagehide', enviarPendiente);
      enviarPendiente();
    };
  }, [guardado]);

  const cambiar = useCallback(
    (id: string, fn: (red: RedTerminales) => CambioRed | null) => {
      const red = actuales.current.find((r) => r.id === id);
      const cambio = red ? fn(red) : null;
      if (!red || !cambio) return;
      const nueva = { ...red, ...cambio };
      poner(actuales.current.map((r) => (r.id === id ? nueva : r)));
      guardado.programar(id);
    },
    [guardado, poner],
  );

  const crear = useCallback(
    async (datos: { nombre?: string; capas?: number[]; plantillaId?: string }) => {
      const red = await pedir<RedTerminales>('POST', '/api/terminales/redes', datos);
      poner([...actuales.current, red]);
      return red;
    },
    [poner],
  );

  const borrar = useCallback(
    async (id: string) => {
      borrando.current.add(id);
      const habiaCambios = await guardado.descartar(id);
      try {
        await pedir('DELETE', rutaRed(id));
        poner(actuales.current.filter((r) => r.id !== id));
      } catch (e) {
        // No se borró: la red sigue en pantalla, así que sus cambios pendientes se vuelven a guardar.
        if (habiaCambios) guardado.programar(id);
        throw e;
      } finally {
        borrando.current.delete(id);
      }
    },
    [guardado, poner],
  );

  const guardarPlantilla = useCallback(
    async (redId: string, nombre: string) => {
      // Lo último que se haya movido tiene que estar guardado antes de copiarlo a la plantilla.
      await guardado.vaciar(redId);
      const p = await pedir<PlantillaRed>('POST', '/api/terminales/plantillas-red', { redId, nombre });
      setPlantillas((l) => [...l, p]);
      return p;
    },
    [guardado],
  );

  const borrarPlantilla = useCallback(async (id: string) => {
    await pedir('DELETE', `/api/terminales/plantillas-red/${enc(id)}`);
    setPlantillas((l) => l.filter((p) => p.id !== id));
  }, []);

  return { redes, plantillas, cargado, error, recargar, crear, cambiar, borrar, guardarPlantilla, borrarPlantilla };
}

/** Terminales que ya ocupan un nodo en alguna red. */
export function sesionesEnRedes(redes: readonly { nodos: readonly NodoRed[] }[]): Set<string> {
  const out = new Set<string>();
  for (const r of redes) for (const n of r.nodos) if (n.sesionId) out.add(n.sesionId);
  return out;
}
