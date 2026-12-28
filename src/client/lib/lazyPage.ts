// Carga diferida de paginas que sobrevive a una recompilacion.
// Cada compilacion genera archivos con nombres nuevos y borra los anteriores; una
// pagina que ya estaba abierta (p. ej. la app instalada en el movil) pide entonces
// un archivo que no existe. En ese caso se recarga una vez para obtener la version
// nueva, en lugar de mostrar un error. Si vuelve a fallar enseguida, se deja ver
// el error (sin bucles de recarga).

import { lazy, type ComponentType } from 'react';

const KEY = 'pos.chunkReloadAt';
const RETRY_WINDOW_MS = 30_000;

interface Deps {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  reload: () => void;
  now: () => number;
}

/** Errores de "no se pudo cargar el modulo" de Chrome, Safari y Firefox. */
export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i.test(msg);
}

export async function importWithReload<T>(factory: () => Promise<T>, deps: Deps): Promise<T> {
  try {
    const mod = await factory();
    deps.storage.removeItem(KEY);
    return mod;
  } catch (err) {
    if (!isChunkLoadError(err)) throw err;
    const last = deps.storage.getItem(KEY);
    if (last !== null && deps.now() - Number(last) < RETRY_WINDOW_MS) throw err;
    deps.storage.setItem(KEY, String(deps.now()));
    deps.reload();
    // La recarga sustituye la pagina: no se resuelve nunca.
    return new Promise<T>(() => {});
  }
}

function browserDeps(): Deps {
  let storage: Deps['storage'];
  try {
    storage = window.sessionStorage;
  } catch {
    const m = new Map<string, string>();
    storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  }
  return { storage, reload: () => window.location.reload(), now: () => Date.now() };
}

/** Como React.lazy, para una exportacion con nombre y con recuperacion tras recompilar. */
export function lazyPage<M, K extends keyof M>(factory: () => Promise<M>, name: K) {
  return lazy(() => importWithReload(factory, browserDeps()).then((m) => ({ default: m[name] as unknown as ComponentType })));
}
