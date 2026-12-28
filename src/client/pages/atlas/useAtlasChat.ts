import { useCallback, useEffect, useState } from 'react';
import type { AtlasChatState, AtlasEngineStatus } from '@shared/atlas';

/** Estado del nucleo segun el motor: trabajando o esperando permiso = «Pensando». */
export function engineCoreStatus(s: AtlasEngineStatus | null | undefined): 'idle' | 'thinking' {
  return s === 'thinking' || s === 'waiting' ? 'thinking' : 'idle';
}

/** POST con la cabecera anti-CSRF; lanza un Error con el mensaje del servidor. También lo usa el chat de la oficina. */
export async function post(path: string, body: unknown = {}, offline = 'Sin conexión con el motor de Atlas'): Promise<void> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Personal-OS': '1' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(offline);
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(j?.error ?? `Error ${res.status}`);
  }
}

/**
 * Chat con el motor de Claude (en vivo por SSE). `state` es null mientras no hay conexion
 * (p. ej. en la pagina de pruebas sin servidor): la pantalla muestra entonces el chat de ejemplo.
 */
export function useAtlasChat(url = '/api/atlas/chat/stream') {
  const [state, setState] = useState<AtlasChatState | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(url);
    es.addEventListener('state', (e) => {
      try {
        setState(JSON.parse((e as MessageEvent<string>).data) as AtlasChatState);
      } catch {
        /* estado corrupto: se conserva el anterior */
      }
    });
    return () => es.close();
  }, [url]);

  const run = useCallback(async (path: string, body?: unknown) => {
    setLocalError(null);
    try {
      await post(path, body);
    } catch (e) {
      setLocalError((e as Error).message);
    }
  }, []);

  const send = useCallback((text: string) => run('/api/atlas/chat', { text }), [run]);
  const answer = useCallback((id: string, allow: boolean) => run('/api/atlas/chat/permission', { id, allow }), [run]);
  const stop = useCallback(() => run('/api/atlas/chat/stop'), [run]);
  const reset = useCallback(() => run('/api/atlas/chat/reset'), [run]);

  return {
    state,
    connected: state !== null,
    busy: state?.status === 'thinking' || state?.status === 'waiting',
    error: localError ?? state?.error ?? null,
    send,
    answer,
    stop,
    reset,
  };
}
