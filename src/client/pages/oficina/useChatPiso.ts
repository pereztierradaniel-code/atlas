import { useCallback, useEffect, useState } from 'react';
import type { NivelPermiso } from '@shared/oficina';
import { post } from '../atlas/useAtlasChat';
import { rutaPiso, type AccionPiso } from './interfaz';

const SIN_CONEXION = 'Sin conexión con la oficina';

/**
 * Acciones del chat del piso. El estado del chat ya llega con la oficina por SSE (`piso.chat`):
 * aquí solo se mandan mensajes, encargos al equipo, respuestas a permisos, el modo automático, parar y empezar de nuevo.
 */
export function useChatPiso(floorId: string) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [floorId]);

  const run = useCallback(
    async (accion: Exclude<AccionPiso, 'informes'>, body?: unknown) => {
      setError(null);
      try {
        await post(rutaPiso(floorId, accion), body, SIN_CONEXION);
        return true;
      } catch (e) {
        setError((e as Error).message);
        return false;
      }
    },
    [floorId],
  );

  return {
    error,
    send: useCallback((text: string) => run('chat', { text }), [run]),
    /** «Encargar al equipo»: el mensaje pasa a ser una tarea del bus (modo coordinador con subagentes). */
    encargar: useCallback((text: string) => run('encargar', { text }), [run]),
    setNivel: useCallback((nivel: NivelPermiso) => run('nivel', { nivel }), [run]),
    reanudar: useCallback(
      async (tareaId: string) => {
        setError(null);
        try {
          await post(`/api/oficina/tareas/${encodeURIComponent(tareaId)}/reanudar`, undefined, SIN_CONEXION);
        } catch (e) {
          setError((e as Error).message);
        }
      },
      [],
    ),
    answer: useCallback((id: string, allow: boolean) => run('permission', { id, allow }), [run]),
    stop: useCallback(() => run('stop'), [run]),
    reset: useCallback(() => run('reset'), [run]),
  };
}
