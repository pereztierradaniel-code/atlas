// Datos de la app de terminales: la lista llega en vivo por SSE (/api/terminales/stream) y los datos fijos
// (proveedores, botones, plantillas, inventario) con un GET al abrir. Las acciones son POST con la cabecera
// anti-CSRF. Ningún dato de la terminal se guarda en el navegador.

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  InventarioCarga,
  NuevaTerminal,
  PlantillaPerfil,
  PlantillaPerfilId,
  ProviderAvailability,
  ProviderConfig,
  QuickButton,
  TerminalesEstado,
  TerminalResumen,
  RolTerminal,
} from '@shared/terminales';
import type { EquipoDeRed, MensajeVisto } from '@shared/equipo';

export interface TerminalesMeta {
  proveedores: ProviderConfig[];
  disponibles: ProviderAvailability[];
  botones: QuickButton[];
  plantillas: PlantillaPerfil[];
  plantillaPorDefecto: PlantillaPerfilId;
  inventario: InventarioCarga;
  raices: string[];
  max: number;
}

/** Error del servidor con su código y los detalles (p. ej. la lista de archivos que parecen secretos). */
export class ErrorApi extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details: unknown = null,
  ) {
    super(message);
  }
}

export async function pedir<T = unknown>(metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', ruta: string, cuerpo?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(ruta, {
      method: metodo,
      headers: metodo === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Personal-OS': '1' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
  } catch {
    throw new ErrorApi('Sin conexión con el servidor de Personal OS', 0);
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string; details?: unknown } | null;
    throw new ErrorApi(j?.error ?? `Error ${res.status}`, res.status, j?.details ?? null);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Archivos que parecen secretos, si el error es el 409 de «revísalos y acepta». */
export function avisosDeSecretos(e: unknown): string[] | null {
  if (!(e instanceof ErrorApi) || e.status !== 409) return null;
  const d = e.details as { avisos?: unknown } | null;
  return Array.isArray(d?.avisos) ? d.avisos.filter((x): x is string => typeof x === 'string') : null;
}

const enc = encodeURIComponent;

export const accionesTerminal = {
  crear: (datos: NuevaTerminal) => pedir<TerminalResumen>('POST', '/api/terminales', datos),
  detener: (id: string) => pedir('POST', `/api/terminales/${enc(id)}/detener`),
  terminar: (id: string) => pedir<TerminalResumen>('POST', `/api/terminales/${enc(id)}/terminar`),
  reanudar: (id: string) => pedir<TerminalResumen>('POST', `/api/terminales/${enc(id)}/reanudar`),
  renombrar: (id: string, nombre: string) => pedir<TerminalResumen>('POST', `/api/terminales/${enc(id)}/nombre`, { nombre }),
  /** Vincula una tarea del dashboard (null la quita). */
  vincularTarea: (id: string, taskId: string | null) => pedir<TerminalResumen>('POST', `/api/terminales/${enc(id)}/tarea`, { taskId }),
  borrar: (id: string) => pedir('DELETE', `/api/terminales/${enc(id)}`),
  entrada: (id: string, datos: string) => pedir('POST', `/api/terminales/${enc(id)}/entrada`, { datos }),
  medidas: (id: string, cols: number, rows: number) => pedir('POST', `/api/terminales/${enc(id)}/medidas`, { cols, rows }),
  carpetas: () => pedir<{ carpetas: { nombre: string; ruta: string }[] }>('GET', '/api/terminales/carpetas'),
  validar: (carpeta: string) => pedir<{ ok: boolean; ruta?: string; errores: string[]; avisos: string[] }>('POST', '/api/terminales/validar', { carpeta }),
  inventario: (carpeta: string) => pedir<InventarioCarga>('GET', `/api/terminales/inventario?carpeta=${enc(carpeta)}`),
  roles: (carpeta: string) => pedir<{ roles: RolTerminal[] }>('GET', `/api/terminales/roles?carpeta=${enc(carpeta)}`),
};

export interface UsoTerminales {
  meta: TerminalesMeta | null;
  sesiones: TerminalResumen[];
  conectado: boolean;
  error: string | null;
  recargar: () => void;
  /** Equipos de las redes y mensajes recientes (paso 8), por el mismo flujo SSE. */
  equipo: EstadoEquipos;
}

export interface EstadoEquipos {
  equipos: Record<string, EquipoDeRed>;
  mensajes: MensajeVisto[];
}

const EQUIPO_VACIO: EstadoEquipos = { equipos: {}, mensajes: [] };
/** Sin latido (cada 15 s) ni cambios en este tiempo, la lista en vivo se da por colgada y se reconecta. */
const LATIDO_MAX_MS = 45_000;

export function useTerminales(): UsoTerminales {
  const [meta, setMeta] = useState<TerminalesMeta | null>(null);
  const [sesiones, setSesiones] = useState<TerminalResumen[]>([]);
  const [conectado, setConectado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  const [equipo, setEquipo] = useState<EstadoEquipos>(EQUIPO_VACIO);

  /** Si ya llegó la lista por el SSE, el GET (que puede llegar más tarde) no la pisa. */
  const enVivo = useRef(false);

  useEffect(() => {
    let vivo = true;
    pedir<TerminalesMeta & TerminalesEstado>('GET', '/api/terminales')
      .then((r) => {
        if (!vivo) return;
        setMeta(r);
        if (!enVivo.current) setSesiones(r.sesiones);
        setError(null);
      })
      .catch((e: Error) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
  }, [vuelta]);

  // Lista en vivo. Si el servidor corta del todo (reinicio, 429…), se reconecta con espera creciente.
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let reloj: ReturnType<typeof setTimeout> | undefined;
    let espera = 1000;
    let ultimaNoticia = Date.now();
    const conectar = () => {
      const actual = new EventSource('/api/terminales/stream');
      es = actual;
      ultimaNoticia = Date.now();
      actual.addEventListener('ping', () => {
        ultimaNoticia = Date.now();
      });
      actual.addEventListener('state', (e) => {
        ultimaNoticia = Date.now();
        try {
          const datos = JSON.parse((e as MessageEvent<string>).data) as TerminalesEstado & { equipo?: EstadoEquipos };
          setSesiones(datos.sesiones);
          if (datos.equipo) setEquipo(datos.equipo);
          enVivo.current = true;
          setConectado(true);
          espera = 1000;
        } catch {
          /* estado corrupto: se conserva el anterior */
        }
      });
      actual.onerror = () => {
        setConectado(false);
        if (actual.readyState !== EventSource.CLOSED) return; // el navegador ya reintenta solo
        reloj = setTimeout(conectar, espera);
        espera = Math.min(15_000, espera * 2);
      };
    };
    conectar();
    // El servidor manda un latido cada 15 s. Si la conexión se queda colgada sin cerrarse (proxy, suspensión del
    // equipo, reinicio del servidor), el navegador no se entera: sin noticias en 45 s se vuelve a abrir.
    const vigia = setInterval(() => {
      if (Date.now() - ultimaNoticia < LATIDO_MAX_MS || es?.readyState === EventSource.CLOSED) return;
      setConectado(false);
      es?.close();
      clearTimeout(reloj);
      conectar();
    }, 5000);
    return () => {
      clearInterval(vigia);
      clearTimeout(reloj);
      es?.close();
    };
  }, [vuelta]);

  const recargar = useCallback(() => setVuelta((v) => v + 1), []);
  return { meta, sesiones, conectado, error, recargar, equipo };
}
