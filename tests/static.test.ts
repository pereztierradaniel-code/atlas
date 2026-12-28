import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Hono } from 'hono';
import { mountClient } from '../src/server/static';

// Fallo real: un archivo de /assets/ que ya no existe (borrado al recompilar) se
// respondia con index.html y codigo 200. El navegador lo rechazaba por tipo MIME y
// el service worker podia guardar ese HTML en cache como si fuera el archivo.

let dir: string;
let app: Hono;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pos-static-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Personal OS</title><link rel="manifest" href="/manifest.webmanifest" /><link rel="icon" href="/favicon.svg" /><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" /><meta name="apple-mobile-web-app-title" content="Personal OS" />');
  writeFileSync(join(dir, 'assets', 'Health-NEW.js'), 'export const x = 1;');
  app = new Hono();
  // serveStatic de Node trabaja con rutas relativas al directorio actual.
  mountClient(app, relative(process.cwd(), dir));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('servir la interfaz compilada', () => {
  it('sirve los archivos que existen con su tipo', async () => {
    const res = await app.request('/assets/Health-NEW.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('javascript');
  });

  it('un archivo inexistente da 404, no la página HTML', async () => {
    const res = await app.request('/assets/Health-OLD.js');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type') ?? '').not.toContain('text/html');
  });

  it('las rutas de la app (sin extensión) devuelven index.html', async () => {
    const res = await app.request('/salud/nutricion');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Personal OS');
  });
});

// Fallo real (2026-11-26): /atlas se servía sin Cache-Control; Electron guardaba el HTML por heurística y seguía
// cargando la compilación vieja (con el service worker sirviendo sus /assets antiguos), así que no se veía ningún cambio.
describe('caché de la interfaz compilada', () => {
  it('las páginas HTML llevan no-cache (siempre se revalidan)', async () => {
    for (const path of ['/', '/atlas', '/organizacion/proyectos', '/index.html']) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('cache-control'), path).toContain('no-cache');
    }
  });

  it('el service worker también lleva no-cache', async () => {
    writeFileSync(join(dir, 'sw.js'), 'self.x = 1;');
    const res = await app.request('/sw.js');
    expect(res.headers.get('cache-control')).toContain('no-cache');
  });

  it('los archivos con hash de /assets/ se guardan para siempre', async () => {
    const res = await app.request('/assets/Health-NEW.js');
    expect(res.headers.get('cache-control')).toContain('immutable');
  });

  it('/oficina se instala como app propia: su manifiesto, iconos y nombre', async () => {
    const html = await (await app.request('/oficina?piso=2')).text();
    expect(html).toContain('<title>Oficina</title>');
    expect(html).toContain('href="/oficina.webmanifest"');
    expect(html).toContain('href="/icons/oficina.svg"');
    expect(html).toContain('href="/icons/oficina-180.png"');
    expect(html).toContain('content="Oficina"');
    expect(html).not.toContain('Personal OS');
  });

  it('el resto de páginas siguen siendo Personal OS', async () => {
    expect(await (await app.request('/')).text()).toContain('href="/manifest.webmanifest"');
  });
});
