import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { capturarWeb, esUrlLocal, TAMANOS, urlDeLaunchJson, urlEnSalida } from '../src/server/captura/web';

describe('captura de webs locales', () => {
  it('solo acepta direcciones de este PC', () => {
    expect(esUrlLocal('http://localhost:5173/')).toBe(true);
    expect(esUrlLocal('http://127.0.0.1:4320/x')).toBe(true);
    expect(esUrlLocal('https://example.com')).toBe(false);
    expect(esUrlLocal('http://localhost.evil.com:80')).toBe(false);
    expect(esUrlLocal('http://user:pw@localhost:80')).toBe(false);
    expect(esUrlLocal('file:///C:/x.html')).toBe(false);
  });

  it('encuentra la última dirección local en la salida, aunque lleve colores', () => {
    const salida = 'VITE ready\n  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\n' + 'luego http://127.0.0.1:4320/.';
    expect(urlEnSalida(salida)).toBe('http://127.0.0.1:4320/');
    expect(urlEnSalida('nada por aquí, ni https://google.com')).toBeNull();
  });

  it('lee el puerto de .claude/launch.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'launch-'));
    mkdirSync(join(dir, '.claude'));
    writeFileSync(join(dir, '.claude', 'launch.json'), JSON.stringify({ configurations: [{ name: 'web', port: 3000 }] }));
    expect(urlDeLaunchJson(dir)).toBe('http://localhost:3000/');
    expect(urlDeLaunchJson(join(dir, 'no-existe'))).toBeNull();
  });

  it('se niega a capturar webs de fuera y pasa el tamaño al navegador', async () => {
    await expect(capturarWeb('https://example.com', TAMANOS[0]!, { navegador: 'x' })).rejects.toThrow(/Solo se capturan/);
    let visto: string[] = [];
    await expect(
      capturarWeb('http://localhost:5173/', TAMANOS[1]!, {
        navegador: 'nav.exe',
        ejecutar: async (_a, args) => {
          visto = args;
        },
      }),
    ).rejects.toThrow(/no generó/);
    expect(visto).toContain('--window-size=500,1000');
    expect(visto.at(-1)).toBe('http://localhost:5173/');
  });
});
