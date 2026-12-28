/** Navegación del rediseño 2026-12 (DISENO §1): una entrada por sección, pestañas dentro.
 *  Datos puros (sin React) para poder probarlos y compartirlos entre el riel, la barra móvil y las páginas. */

export type TabDef = { key: string; label: string };
export type Seccion = { to: string; label: string; short: string; icon: string; tabs?: TabDef[] };

export const SECCIONES: Seccion[] = [
  { to: '/', label: 'Inicio', short: 'Inicio', icon: 'home' },
  { to: '/actualidad', label: 'Actualidad y correo', short: 'Actualidad', icon: 'news' },
  {
    to: '/organizacion',
    label: 'Organización',
    short: 'Organización',
    icon: 'org',
    tabs: [
      { key: 'organizador', label: 'Organizador' },
      { key: 'tareas', label: 'Tareas' },
      { key: 'proyectos', label: 'Proyectos' },
      { key: 'daily', label: 'Daily tasks' },
    ],
  },
  {
    to: '/salud',
    label: 'Salud',
    short: 'Salud',
    icon: 'health',
    tabs: [
      { key: 'gimnasio', label: 'Gimnasio' },
      { key: 'nutricion', label: 'Nutrición' },
      { key: 'sueno', label: 'Sueño' },
      { key: 'animo', label: 'Ánimo' },
      { key: 'conclusion', label: 'Conclusión' },
    ],
  },
  { to: '/finanzas', label: 'Finanzas', short: 'Finanzas', icon: 'finance' },
  { to: '/estadisticas', label: 'Estadísticas', short: 'Estadísticas', icon: 'stats' },
  { to: '/cerebro', label: 'Cerebro', short: 'Cerebro', icon: 'brain' },
];

/** Secciones de la barra inferior en móvil; la quinta casilla es «Más». */
export const MOVIL = ['/', '/actualidad', '/organizacion', '/salud'];

/** Rutas antiguas que siguen funcionando (enlaces guardados, widgets). */
export const REDIRECTS: { from: string; to: string; prefix?: boolean }[] = [
  { from: '/godeye', to: '/', prefix: true },
  { from: '/organizacion/tiempo', to: '/organizacion' },
  { from: '/organizacion/banco', to: '/finanzas' },
  { from: '/organizacion/calendario', to: '/' },
];

export function redirectFor(pathname: string): string | null {
  const p = pathname.replace(/\/+$/, '') || '/';
  for (const r of REDIRECTS) {
    if (p === r.from || (r.prefix && p.startsWith(r.from + '/'))) return r.to;
  }
  return null;
}

export function seccionDe(pathname: string): Seccion {
  return SECCIONES.find((s) => (s.to === '/' ? pathname === '/' : pathname === s.to || pathname.startsWith(s.to + '/'))) ?? SECCIONES[0]!;
}

/** Pestaña activa de una sección: la de la URL si existe, si no la primera. */
export function tabDe(seccion: Seccion, tab: string | undefined): string {
  const tabs = seccion.tabs ?? [];
  return tabs.some((t) => t.key === tab) ? tab! : (tabs[0]?.key ?? '');
}
