// Service worker de Personal OS.
// - Nunca guarda en cache respuestas de /api (datos personales, siempre frescos).
// - Recursos con hash (/assets/*): cache primero, son inmutables.
// - Navegacion: red primero; sin conexion se sirve la ultima version de la app,
//   que mostrara los avisos de "sin conexion" en cada modulo.

// v2: descarta caches antiguas que pudieran tener HTML guardado en lugar de un archivo de /assets/.
// v3: descarta los /assets/ de compilaciones viejas que seguían sirviéndose con un HTML guardado por heurística.
// v4: iconos nuevos (los de /icons/ se sirven primero desde la caché).
// v5: /oficina trae su propio HTML y no debe guardarse como la portada.
const CACHE = 'pos-shell-v5';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      // Siempre la página fresca (revalidando la caché HTTP): si no, una página vieja carga una compilación vieja.
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        .then((res) => {
          const copy = res.clone();
          if (res.ok && url.pathname !== '/oficina') caches.open(CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            // Nunca guardar una pagina HTML como si fuera un archivo de la app.
            if (res.ok && !(res.headers.get('content-type') || '').includes('text/html')) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
