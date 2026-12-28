// Datos del Cerebro compartidos por la página y la ventana del Inicio: el grafo de la bóveda
// y la actividad en vivo de la araña (lo que Claude lee, escribe o busca).

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { GraphNote } from './graph';
import { useSpiderActivity } from './useSpiderActivity';

export function useBrainData() {
  const { events, live, latest, ready } = useSpiderActivity();
  const graph = useQuery({ queryKey: ['vault', 'graph'], queryFn: () => api.get<{ notes: GraphNote[] }>('/vault/graph') });
  // Cambios recientes que llegan por SSE (para el anillo de la esfera y la lista «Cambios recientes»).
  const [cambios, setCambios] = useState<{ path: string; t: number; at: number }[]>([]);
  useVaultEvents((paths) => setCambios((prev) => [...paths.map((path) => ({ path, t: performance.now(), at: Date.now() })), ...prev.filter((c) => !paths.includes(c.path))].slice(0, 20)));

  const notes = useMemo(() => graph.data?.notes ?? [], [graph.data]);
  // Ruta canonica de cada nota sin distinguir mayusculas (Windows no las distingue).
  const canonical = useMemo(() => new Map(notes.map((n) => [n.path.toLowerCase(), n.path])), [notes]);

  // Notas que ha tocado la arana (en orden, sin repetir).
  const visited = useMemo(() => {
    const order: string[] = [];
    for (const e of events) {
      const path = canonical.get(e.path.toLowerCase());
      if (e.kind === 'search' || !path) continue;
      const i = order.indexOf(path);
      if (i >= 0) order.splice(i, 1);
      order.push(path);
    }
    return order;
  }, [events, canonical]);

  return { graph, notes, canonical, visited, events, live, latest, historyReady: ready, cambios };
}

/** Cambios de la bóveda en vivo (SSE): al cambiar una nota en Obsidian se refrescan grafo, nota abierta y notas rápidas. */
export function useVaultEvents(onCambio?: (paths: string[]) => void) {
  const qc = useQueryClient();
  const cb = useRef(onCambio);
  cb.current = onCambio;
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/vault/events');
    es.addEventListener('cambio', (ev) => {
      let paths: string[] = [];
      try {
        paths = (JSON.parse((ev as MessageEvent).data) as { paths: string[] }).paths;
      } catch {
        /* aviso mal formado: se refresca todo igual */
      }
      void qc.invalidateQueries({ queryKey: ['vault'] });
      void qc.invalidateQueries({ queryKey: ['quickNotes'] });
      cb.current?.(paths);
    });
    return () => es.close();
  }, [qc]);
}
