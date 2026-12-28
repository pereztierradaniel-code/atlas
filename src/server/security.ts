// Middlewares de seguridad.
// - Rechaza cabeceras Host ajenas (proteccion frente a DNS rebinding). Ademas de
//   localhost solo se aceptan los nombres exactos de ALLOWED_HOSTS (p. ej. el
//   nombre de Tailscale del equipo).
// - Exige una cabecera propia y un Origin coherente en las peticiones que
//   modifican datos (proteccion CSRF: un formulario de otra web no puede anadirla).
// - Anade cabeceras de seguridad.

import type { MiddlewareHandler } from 'hono';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const CSRF_HEADER = 'x-personal-os';

/** Nombre de host sin puerto, en minusculas. */
export function hostname(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0]!;
}

export const isLocalHost = (host: string | undefined) => Boolean(host && LOCAL_HOSTS.has(hostname(host)));

export function hostMatcher(extraHosts: string[]): (host: string | undefined) => boolean {
  const allowed = new Set([...LOCAL_HOSTS, ...extraHosts.map((h) => hostname(h)).filter(Boolean)]);
  return (host) => Boolean(host && allowed.has(hostname(host)));
}

export function hostGuard(isAllowed: (host: string | undefined) => boolean): MiddlewareHandler {
  return async (c, next) => {
    if (!isAllowed(c.req.header('host'))) return c.json({ error: 'Host no permitido' }, 403);
    await next();
  };
}

export function csrfGuard(isAllowed: (host: string | undefined) => boolean): MiddlewareHandler {
  return async (c, next) => {
    const m = c.req.method;
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
    if (c.req.header(CSRF_HEADER) !== '1') return c.json({ error: 'Petición no autorizada' }, 403);
    const origin = c.req.header('origin');
    if (origin) {
      let originHost: string | undefined;
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = undefined;
      }
      if (!isAllowed(originHost)) return c.json({ error: 'Origen no permitido' }, 403);
    }
    await next();
  };
}

export function securityHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    // SAMEORIGIN: Atlas incrusta el Personal OS (capa de cristal) desde el mismo servidor; nadie más puede.
    c.header('X-Frame-Options', 'SAMEORIGIN');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data: blob: https://i.ytimg.com",
        "style-src 'self' 'unsafe-inline'",
        // wasm-unsafe-eval y blob: solo para el detector local de la palabra «Atlas» (vosk, WebAssembly).
        "script-src 'self' 'wasm-unsafe-eval'",
        // data: solo para que el worker de vosk lea su propio WebAssembly incrustado (no sale nada fuera).
        "connect-src 'self' data:",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        // Solo God's Eye View local (apartado «God eye»), el propio Personal OS dentro de Atlas y la vista
        // previa de Terminales: webs de desarrollo del propio PC (cualquier puerto, nunca otro host).
        "frame-src 'self' http://localhost:4173 http://localhost:* http://127.0.0.1:* http://[::1]:*",
        "frame-ancestors 'self'",
        "base-uri 'none'",
        "form-action 'self'",
      ].join('; '),
    );
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store');
  };
}
