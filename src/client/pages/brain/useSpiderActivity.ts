// Actividad en vivo de la arana: lo que Claude lee, escribe o busca en la boveda mientras trabaja.
// El servidor la emite por /api/vault/activity (Server-Sent Events) a partir del hook de Claude Code.
// Una sola conexion compartida por todos los que la usan (pagina Cerebro y ventanas Cerebro del Inicio),
// con contador de referencias: se abre con el primer suscriptor y se cierra al irse el ultimo.

import { useRef, useSyncExternalStore } from 'react';

export interface SpiderEvent {
  ts: string;
  kind: 'read' | 'write' | 'search';
  /** Ruta de la nota (o carpeta en las busquedas) relativa a la boveda. */
  path: string;
  tool?: string;
}

interface SpiderState {
  events: SpiderEvent[];
  live: boolean;
  /** Ultimo evento llegado en vivo (el historial del principio no cuenta: no debe mover nada al abrir). */
  latest: SpiderEvent | null;
  /** Ya ha llegado el historial del principio (aunque venga vacio). */
  ready: boolean;
}

const MAX_EVENTS = 200;
const EMPTY: SpiderState = { events: [], live: false, latest: null, ready: false };

const isEvent = (v: unknown): v is SpiderEvent => {
  const e = v as SpiderEvent;
  return Boolean(e) && typeof e.ts === 'string' && typeof e.path === 'string' && ['read', 'write', 'search'].includes(e.kind);
};

const parse = (data: string): unknown => {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
};

function createSpiderStore() {
  let state = EMPTY;
  let source: EventSource | null = null;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<SpiderState>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };

  const open = () => {
    // EventSource reconecta solo si se corta la conexion.
    const s = new EventSource('/api/vault/activity');
    s.onopen = () => set({ live: true });
    s.onerror = () => set({ live: false });
    s.addEventListener('backlog', (e) => {
      const list = parse((e as MessageEvent<string>).data);
      set(Array.isArray(list) ? { events: list.filter(isEvent).slice(-MAX_EVENTS), ready: true } : { ready: true });
    });
    s.addEventListener('spider', (e) => {
      const ev = parse((e as MessageEvent<string>).data);
      if (!isEvent(ev)) return;
      set({ events: [...state.events, ev].slice(-MAX_EVENTS), latest: ev });
    });
    return s;
  };

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (!source) source = open();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && source) {
          source.close();
          source = null;
          state = EMPTY;
        }
      };
    },
    getSnapshot: (): SpiderState => state,
  };
}

/** Almacen compartido (exportado para las pruebas). */
export const spiderStore = createSpiderStore();

export function useSpiderActivity(): SpiderState {
  const snap = useSyncExternalStore(spiderStore.subscribe, spiderStore.getSnapshot, () => EMPTY);
  // Para quien se monta con la conexion ya abierta, el ultimo evento anterior tampoco cuenta.
  const seenAtMount = useRef(snap.latest);
  return snap.latest !== null && snap.latest === seenAtMount.current ? { ...snap, latest: null } : snap;
}
