import { describe, expect, it, vi } from 'vitest';
import { importWithReload, isChunkLoadError } from '../src/client/lib/lazyPage';

// Fallo real reproducido: tras recompilar, una pagina abierta pide un archivo
// de pagina que ya no existe y React Router muestra "Unexpected Application Error".

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

const chunkError = new TypeError('Failed to fetch dynamically imported module: http://127.0.0.1:4310/assets/Health-OLD.js');

describe('carga de páginas tras una recompilación', () => {
  it('reconoce los errores de carga de módulos de Chrome, Safari y Firefox', () => {
    expect(isChunkLoadError(chunkError)).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
  });

  it('si falta el archivo de la página, recarga la app una vez en lugar de mostrar el error', async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    const pending = importWithReload(() => Promise.reject(chunkError), { storage, reload, now: () => 1000 });
    await Promise.resolve();
    await Promise.resolve();
    expect(reload).toHaveBeenCalledTimes(1);
    // La promesa queda pendiente: la recarga sustituye la pagina.
    const settled = await Promise.race([pending.then(() => 'resuelta', () => 'rechazada'), new Promise((r) => setTimeout(() => r('pendiente'), 20))]);
    expect(settled).toBe('pendiente');
  });

  it('no entra en bucle: si ya recargó hace poco, deja ver el error', async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    storage.setItem('pos.chunkReloadAt', '1000');
    await expect(importWithReload(() => Promise.reject(chunkError), { storage, reload, now: () => 5000 })).rejects.toBe(chunkError);
    expect(reload).not.toHaveBeenCalled();
  });

  it('otros errores no provocan recarga', async () => {
    const reload = vi.fn();
    const other = new Error('fallo de render');
    await expect(importWithReload(() => Promise.reject(other), { storage: memoryStorage(), reload, now: () => 1 })).rejects.toBe(other);
    expect(reload).not.toHaveBeenCalled();
  });

  it('una carga correcta devuelve el módulo y limpia la marca', async () => {
    const storage = memoryStorage();
    storage.setItem('pos.chunkReloadAt', '1');
    const mod = await importWithReload(() => Promise.resolve({ default: 'ok' }), { storage, reload: vi.fn(), now: () => 100_000 });
    expect(mod).toEqual({ default: 'ok' });
    expect(storage.getItem('pos.chunkReloadAt')).toBeNull();
  });
});
