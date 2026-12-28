// Sirve la interfaz compilada (modo produccion).
// - Los archivos que existen se sirven tal cual.
// - Una ruta con extension que no existe (p. ej. un /assets/*.js borrado al
//   recompilar) da 404: devolver index.html con 200 hace que el navegador lo
//   rechace por tipo MIME y que el service worker lo guarde como si fuera el archivo.
// - El resto de rutas (las paginas de la app) devuelven index.html.

import { readFile } from 'node:fs/promises';
import type { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';

// La Oficina se instala en el móvil como app aparte. El móvil lee nombre, icono y dirección de arranque
// del HTML y del manifiesto al instalar, así que hay que cambiarlos aquí y no desde React.
const CAMBIOS_OFICINA: [string, string][] = [
  ['href="/manifest.webmanifest"', 'href="/oficina.webmanifest"'],
  ['href="/favicon.svg"', 'href="/icons/oficina.svg"'],
  ['href="/icons/apple-touch-icon.png"', 'href="/icons/oficina-180.png"'],
  ['name="apple-mobile-web-app-title" content="Personal OS"', 'name="apple-mobile-web-app-title" content="Oficina"'],
  ['<title>Personal OS</title>', '<title>Oficina</title>'],
];

export function mountClient(app: Hono, root: string): void {
  // Caché: los /assets/ llevan hash en el nombre (inmutables); el HTML y sw.js deben revalidarse siempre,
  // si no el navegador (o Electron) guarda la página por heurística y sigue cargando una compilación vieja.
  app.use('/*', async (c, next) => {
    await next();
    if (c.req.path.startsWith('/api/') || !c.res.ok) return;
    const type = c.res.headers.get('content-type') ?? '';
    if (c.req.path.startsWith('/assets/')) c.header('Cache-Control', 'public, max-age=31536000, immutable');
    else if (type.includes('text/html') || c.req.path === '/sw.js') c.header('Cache-Control', 'no-cache');
  });
  app.use('/*', serveStatic({ root }));
  app.get('/oficina', async (c) => {
    const html = await readFile(`${root}/index.html`, 'utf8');
    return c.html(CAMBIOS_OFICINA.reduce((h, [antes, despues]) => h.replace(antes, despues), html));
  });
  app.get('*', async (c, next) => {
    if (/\.[a-z0-9]+$/i.test(c.req.path)) return c.text('No encontrado', 404);
    await next();
  });
  app.get('*', serveStatic({ path: `${root}/index.html` }));
}
