import { useCallback, useEffect, useState } from 'react';
import type { AtlasSnapshot } from '@shared/atlas';

/** Marca una tarea como hecha o pendiente en la foto local (respuesta inmediata, antes de que conteste el servidor). */
export function applyToggle(s: AtlasSnapshot, id: string, done: boolean): AtlasSnapshot {
  const tasks = s.tasks.map((t) => (t.id === id ? { ...t, done } : t));
  const todays = tasks.filter((t) => !t.late);
  return { ...s, tasks, stats: { ...s.stats, done: todays.filter((t) => t.done).length } };
}

/**
 * Datos reales de Atlas en vivo (SSE). `data` es null mientras no hay conexion
 * (o si no hay servidor, como en la pagina de pruebas): la pantalla usa entonces datos de ejemplo.
 * `toggleTask` guarda el cambio en la misma base de datos que el dashboard.
 */
export function useAtlasData(url = '/api/atlas/stream') {
  const [data, setData] = useState<AtlasSnapshot | null>(null);
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(url);
    es.addEventListener('snapshot', (e) => {
      try {
        setData(JSON.parse((e as MessageEvent<string>).data) as AtlasSnapshot);
      } catch {
        /* foto corrupta: se conserva la anterior */
      }
    });
    return () => es.close();
  }, [url]);

  const toggleTask = useCallback(async (id: string, done: boolean) => {
    setData((prev) => (prev ? applyToggle(prev, id, done) : prev));
    try {
      await fetch(`/api/tasks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Personal-OS': '1' },
        body: JSON.stringify({ status: done ? 'completada' : 'pendiente' }),
      });
    } catch {
      /* sin red: la foto real de abajo corrige la marca */
    }
    try {
      const r = await fetch('/api/atlas/today');
      if (r.ok) setData((await r.json()) as AtlasSnapshot);
    } catch {
      /* se corregira con el siguiente aviso en vivo */
    }
  }, []);

  return { data, toggleTask };
}
