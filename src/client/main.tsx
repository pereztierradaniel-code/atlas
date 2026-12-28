import { StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './styles/app.css';
import './styles/glass.css';
import './styles/shell.css';
import { instalarEmbed } from './lib/embed';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { AuthGate } from './components/AuthGate';
import { PrefsProvider } from './lib/prefs';
import { LoadingBlock } from './components/ui';
import { HomePage } from './pages/Home';
import { NotFound } from './pages/NotFound';
import { RouteError } from './components/RouteError';
import { lazyPage } from './lib/lazyPage';
import { ConIcono } from './lib/iconoPagina';
import { esMovil } from './lib/movil';
import { REDIRECTS } from './lib/routes';

// Carga diferida: cada pagina se descarga al visitarla (Estadisticas incluye la libreria de graficos).
// lazyPage recarga la app si una recompilacion ha borrado el archivo de la pagina.
const NewsPage = lazyPage(() => import('./pages/News'), 'NewsPage');
const HealthPage = lazyPage(() => import('./pages/Health'), 'HealthPage');
const OrganizationPage = lazyPage(() => import('./pages/Organization'), 'OrganizationPage');
const StatsPage = lazyPage(() => import('./pages/Stats'), 'StatsPage');
const FinancePage = lazyPage(() => import('./pages/Finance'), 'FinancePage');
// God eye sale de la navegación (rediseño 2026-12): pages/GodEye.tsx se conserva, /godeye redirige a Inicio.
const BrainPage = lazyPage(() => import('./pages/Brain'), 'BrainPage');
// Atlas (Jarvis): pantalla completa, sin el marco ni el menu del dashboard.
const AtlasPage = lazyPage(() => import('./pages/atlas/Atlas'), 'AtlasPage');
// Oficina de subagentes (fase 6): tambien a pantalla completa.
const OficinaPage = lazyPage(() => import('./pages/oficina/Oficina'), 'OficinaPage');
// App de terminales (fase 7): tambien a pantalla completa, en su propia ventana de Electron.
const TerminalesPage = lazyPage(() => import('./pages/terminales/Terminales'), 'TerminalesPage');
// Ventana flotante de la vista previa de Terminales (la abre «Sacar a ventana»).
const VentanaVistaPage = lazyPage(() => import('./pages/terminales/VentanaVista'), 'VentanaVistaPage');

const page = (el: ReactNode) => <Suspense fallback={<LoadingBlock lines={6} />}>{el}</Suspense>;

// Dentro de Atlas (iframe con ?embed=atlas): piel de cristal antes del primer pintado.
instalarEmbed();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true },
  },
});

// Secciones del rediseño 2026-12 (lib/routes.ts) y redirecciones de las rutas antiguas.
const redirects = REDIRECTS.flatMap((r) => {
  const path = r.from.slice(1);
  const el = <Navigate to={r.to} replace />;
  return r.prefix ? [{ path, element: el }, { path: `${path}/*`, element: el }] : [{ path, element: el }];
});

const router = createBrowserRouter([
  { path: '/atlas', element: esMovil(window) ? <Navigate to="/" replace /> : page(<AtlasPage />) },
  { path: '/oficina', element: page(<ConIcono nombre="oficina"><OficinaPage /></ConIcono>) },
  { path: '/terminales', element: page(<ConIcono nombre="terminales"><TerminalesPage /></ConIcono>) },
  { path: '/terminales/vista', element: page(<VentanaVistaPage />) },
  {
    path: '/',
    element: <Layout />,
    children: [
      {
        // Los errores de una pagina se muestran dentro del marco (menu incluido), no a pantalla completa.
        errorElement: <RouteError />,
        children: [
      ...redirects,
      { index: true, element: <HomePage /> },
      { path: 'actualidad', element: page(<NewsPage />) },
      { path: 'salud/:tab?', element: page(<HealthPage />) },
      { path: 'organizacion/:tab?', element: page(<OrganizationPage />) },
      { path: 'finanzas', element: page(<FinancePage />) },
      { path: 'estadisticas', element: page(<StatsPage />) },
      { path: 'cerebro', element: page(<BrainPage />) },
      { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthGate>
          <PrefsProvider>
            <RouterProvider router={router} />
          </PrefsProvider>
        </AuthGate>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);

// App instalable: el service worker solo se registra en la version compilada,
// para no interferir con la recarga en caliente del desarrollo.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* sin service worker la app sigue funcionando con conexion */
    });
  });
}
