import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useParams } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import {
  BarChart3,
  Brain,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  HeartPulse,
  Hexagon,
  Home,
  LogOut,
  Menu,
  Newspaper,
  Settings as SettingsIcon,
  Sparkles,
  Wallet,
  X,
  type LucideIcon,
  NotebookPen,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { addDays, toTimeStr } from '@shared/time';
import { api } from '../lib/api';
import { useInvalidate, useMeta } from '../lib/data';
import { usePrefs } from '../lib/prefs';
import { MOVIL, SECCIONES, seccionDe, tabDe, type Seccion } from '../lib/routes';
import { Button } from './ui';
import { SettingsDialog } from './SettingsDialog';
import { NotesPanel, abrirNotas } from './NotesPanel';
import { useAuthStatus } from './AuthGate';
import { useToast } from './Toast';
import { EMBED_GLASS } from '../lib/embed';

const ICONS: Record<string, LucideIcon> = {
  home: Home,
  news: Newspaper,
  org: CalendarRange,
  health: HeartPulse,
  finance: Wallet,
  stats: BarChart3,
  brain: Brain,
};

/** Se mantiene por compatibilidad con quien importe PAGES: ahora son las secciones del rediseño. */
export const PAGES = SECCIONES;

const CALMA_KEY = 'pos.calma';
const PLEGADA_KEY = 'pos.sidebarCollapsed';

/** Puente de Electron: solo existe cuando Personal OS se abre desde Atlas. */
const atlasShell = () => (window as unknown as { atlasShell?: { closeOS?: () => Promise<unknown> } }).atlasShell;

function readCalma(): boolean {
  try {
    return localStorage.getItem(CALMA_KEY) === '1';
  } catch {
    return false;
  }
}

/** «Reducir efectos» (DISENO §9): quita animaciones y desenfoques. Se guarda en este navegador. */
function useCalma(): [boolean, () => void] {
  const [calma, setCalma] = useState(readCalma);
  useEffect(() => {
    document.documentElement.classList.toggle('calma', calma);
    try {
      localStorage.setItem(CALMA_KEY, calma ? '1' : '0');
    } catch {
      /* almacenamiento no disponible */
    }
  }, [calma]);
  return [calma, () => setCalma((c) => !c)];
}

const reducido = () => document.documentElement.classList.contains('calma') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Layout() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [masOpen, setMasOpen] = useState(false);
  const [calma, toggleCalma] = useCalma();
  // Piel de Atlas (DISENO §4, barra B): 262 px, plegada a 76. En la piel A el riel ya mide 72.
  const [plegada, setPlegada] = useState(() => {
    try {
      return localStorage.getItem(PLEGADA_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(PLEGADA_KEY, plegada ? '1' : '0');
    } catch {
      /* almacenamiento no disponible */
    }
  }, [plegada]);
  const location = useLocation();
  const seccion = seccionDe(location.pathname);

  // Publicaciones de X al abrir la app (el servidor no vuelve a leer si lo hizo hace menos de 2 min).
  const invalidate = useInvalidate();
  useEffect(() => {
    api.post('/posts/sync?auto=1').then(() => invalidate('posts'), () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.title = `${seccion.label} · Personal OS`;
  }, [seccion.label]);

  useEffect(() => setMasOpen(false), [location.pathname]);

  return (
    <div className="shell" data-plegada={plegada}>
      <a href="#contenido" className="skip-link">
        Saltar al contenido
      </a>
      <Rail seccion={seccion} calma={calma} onCalma={toggleCalma} onSettings={() => setSettingsOpen(true)} plegada={plegada} onPlegar={() => setPlegada((p) => !p)} />

      <div className="main">
        <Header seccion={seccion} onSettings={() => setSettingsOpen(true)} showDate={seccion.to === '/' || seccion.to === '/salud'} />
        <main id="contenido" className="content" tabIndex={-1}>
          <DemoBanner />
          {/* La entrada con desenfoque se repite solo al cambiar de sección, no al cambiar de pestaña. */}
          <div key={seccion.to} className="page-enter">
            <PageTitle seccion={seccion} />
            <Outlet />
          </div>
        </main>
      </div>

      <NotesPanel />

      <nav className="mobile-nav" aria-label="Navegación principal (móvil)">
        {MOVIL.map((to) => {
          const s = SECCIONES.find((x) => x.to === to)!;
          const Icon = ICONS[s.icon]!;
          return (
            <NavLink key={s.to} to={s.to} end={s.to === '/'}>
              <Icon size={21} aria-hidden />
              <span>{s.short}</span>
            </NavLink>
          );
        })}
        <button type="button" onClick={() => setMasOpen(true)} aria-expanded={masOpen} aria-haspopup="dialog" aria-current={MOVIL.includes(seccion.to) ? undefined : 'page'}>
          <Menu size={21} aria-hidden />
          <span>Más</span>
        </button>
      </nav>

      {masOpen && <MasSheet onClose={() => setMasOpen(false)} onSettings={() => setSettingsOpen(true)} calma={calma} onCalma={toggleCalma} />}

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

/** Riel A (DISENO §4): 72 px, iconos, etiqueta al pasar o enfocar y píldora que se estira. */
function Rail({
  seccion,
  calma,
  onCalma,
  onSettings,
  plegada,
  onPlegar,
}: {
  seccion: Seccion;
  calma: boolean;
  onCalma: () => void;
  onSettings: () => void;
  plegada: boolean;
  onPlegar: () => void;
}) {
  const navRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const prevTop = useRef<number | null>(null);

  const place = () => {
    const nav = navRef.current;
    const pill = pillRef.current;
    const a = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !pill) return;
    if (!a) {
      pill.style.opacity = '0';
      return;
    }
    const top = a.offsetTop;
    const bottom = nav.clientHeight - (top + a.offsetHeight);
    const baja = prevTop.current != null && top > prevTop.current;
    // El borde de delante llega antes (360 ms) que el de atrás (550 ms).
    const lead = '360ms cubic-bezier(.22,.9,.25,1)';
    const trail = '550ms cubic-bezier(.3,.8,.2,1)';
    pill.style.transition = prevTop.current == null || reducido() ? 'none' : `top ${baja ? trail : lead}, bottom ${baja ? lead : trail}`;
    pill.style.top = `${top}px`;
    pill.style.bottom = `${bottom}px`;
    pill.style.opacity = '1';
    prevTop.current = top;
  };

  useLayoutEffect(place, [seccion.to]);
  // Al plegar la barra de Atlas cambia la altura de los enlaces: se recoloca la píldora cuando acaba.
  useEffect(() => {
    const t = window.setTimeout(place, reducido() ? 0 : 380);
    return () => window.clearTimeout(t);
  }, [plegada]);
  useEffect(() => {
    const onResize = () => {
      prevTop.current = null;
      place();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return (
    <aside className="rail" aria-label="Navegación principal">
      <div className="rail-brand">
        <span className="rail-logo" aria-hidden>
          P
        </span>
        <span className="rail-label">Personal OS</span>
      </div>
      {EMBED_GLASS && (
        <button type="button" className="rail-pliega" onClick={onPlegar} aria-expanded={!plegada} aria-label={plegada ? 'Expandir barra lateral' : 'Plegar barra lateral'}>
          <ChevronLeft size={16} aria-hidden />
        </button>
      )}
      <div className="rail-nav" ref={navRef}>
        <span className="rail-pill" ref={pillRef} aria-hidden />
        {SECCIONES.map((s) => {
          const Icon = ICONS[s.icon]!;
          return (
            <NavLink key={s.to} to={s.to} end={s.to === '/'} className="rail-link" aria-label={s.label} data-tip={s.label}>
              <Icon size={20} aria-hidden />
              <span className="rail-label">{s.label}</span>
            </NavLink>
          );
        })}
      </div>
      <div className="rail-foot">
        {atlasShell()?.closeOS && (
          <button type="button" className="rail-link" onClick={() => void atlasShell()?.closeOS?.()} aria-label="Volver a Atlas" data-tip="Volver a Atlas">
            <Hexagon size={18} aria-hidden />
            <span className="rail-label">Volver a Atlas</span>
          </button>
        )}
        <button type="button" className="rail-link" onClick={onCalma} aria-pressed={calma} aria-label="Reducir efectos" data-tip={calma ? 'Efectos reducidos' : 'Reducir efectos'}>
          <Sparkles size={18} aria-hidden />
          <span className="rail-label">{calma ? 'Efectos reducidos' : 'Reducir efectos'}</span>
        </button>
        <button type="button" className="rail-link" onClick={onSettings} aria-label="Ajustes" data-tip="Ajustes">
          <SettingsIcon size={18} aria-hidden />
          <span className="rail-label">Ajustes</span>
        </button>
        <LogoutButton />
      </div>
    </aside>
  );
}

/** Hoja «Más» de la barra móvil: el resto de secciones y los ajustes. */
function MasSheet({ onClose, onSettings, calma, onCalma }: { onClose: () => void; onSettings: () => void; calma: boolean; onCalma: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="mas-sheet" aria-label="Más secciones" onClose={onClose} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="spread">
        <strong>Más</strong>
        <Button variant="ghost" icon aria-label="Cerrar" onClick={onClose}>
          <X size={18} />
        </Button>
      </div>
      <ul>
        {SECCIONES.filter((s) => !MOVIL.includes(s.to)).map((s) => {
          const Icon = ICONS[s.icon]!;
          return (
            <li key={s.to}>
              <NavLink to={s.to}>
                <Icon size={20} aria-hidden />
                {s.label}
              </NavLink>
            </li>
          );
        })}
        <li>
          <button type="button" onClick={onCalma} aria-pressed={calma}>
            <Sparkles size={20} aria-hidden />
            {calma ? 'Efectos reducidos' : 'Reducir efectos'}
          </button>
        </li>
        <li>
          <button
            type="button"
            onClick={() => {
              onClose();
              onSettings();
            }}
          >
            <SettingsIcon size={20} aria-hidden />
            Ajustes
          </button>
        </li>
      </ul>
    </dialog>
  );
}

/** Título grande de la página (DISENO §3: 28 a 38 px). En Inicio, el saludo. */
function PageTitle({ seccion }: { seccion: Seccion }) {
  const prefs = usePrefs();
  const { tab } = useParams();
  if (seccion.to === '/') {
    const hour = Number(toTimeStr(new Date(), prefs.tz).slice(0, 2));
    return (
      <div className="page-head">
        <h1>
          {greetingFor(hour)}, {prefs.settings.userName}
        </h1>
        <p className="cap">{prefs.dateLong(prefs.today())}</p>
      </div>
    );
  }
  const t = seccion.tabs?.find((x) => x.key === tabDe(seccion, tab));
  return (
    <div className="page-head">
      <h1>{t ? t.label : seccion.label}</h1>
      {t && <p>{seccion.label}</p>}
    </div>
  );
}

function greetingFor(hour: number): string {
  if (hour < 6) return 'Buenas noches';
  if (hour < 14) return 'Buenos días';
  if (hour < 21) return 'Buenas tardes';
  return 'Buenas noches';
}

function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    // Se sincroniza con el cambio de segundo para que la hora no se desfase.
    let timer = 0;
    const tick = () => {
      setNow(new Date());
      timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    return () => window.clearTimeout(timer);
  }, []);
  return now;
}

function Header({ seccion, onSettings, showDate }: { seccion: Seccion; onSettings: () => void; showDate: boolean }) {
  const prefs = usePrefs();
  const now = useClock();
  const { tab } = useParams();
  const time = toTimeStr(now, prefs.tz);
  const seconds = new Intl.DateTimeFormat('en-US', { timeZone: prefs.tz, second: '2-digit' }).format(now).padStart(2, '0');
  const today = prefs.today();
  const isToday = prefs.selectedDate === today;
  const t = seccion.tabs?.find((x) => x.key === tabDe(seccion, tab));

  return (
    <header className="header topbar">
      <nav className="crumbs" aria-label="Estás en">
        {t ? (
          <>
            <span>{seccion.label}</span>
            <ChevronRight size={12} aria-hidden />
            <b>{t.label}</b>
          </>
        ) : (
          <b>{seccion.label}</b>
        )}
      </nav>
      <p className="topbar-clock">
        <time className="clock" dateTime={now.toISOString()} aria-label={`Hora local ${time}`}>
          {time}
          <span className="faint">:{seconds}</span>
        </time>
        <span className="faint" title={prefs.tzIsConfigured ? 'Zona horaria configurada' : 'Zona horaria detectada del navegador; configúrala en Ajustes'}>
          {' '}
          · {prefs.tz}
          {!prefs.tzIsConfigured && ' (detectada)'}
        </span>
      </p>
      <div className="header-controls">
        {showDate && (
          <div className="row" style={{ gap: 4 }}>
            <Button size="sm" variant="ghost" icon aria-label="Día anterior" onClick={() => prefs.setSelectedDate(addDays(prefs.selectedDate, -1))}>
              ‹
            </Button>
            <label className="sr-only" htmlFor="header-date">
              Día seleccionado
            </label>
            <input
              id="header-date"
              className="input"
              type="date"
              style={{ minHeight: 32, width: 150 }}
              value={prefs.selectedDate}
              max={today}
              onChange={(e) => e.target.value && prefs.setSelectedDate(e.target.value)}
            />
            <Button size="sm" variant="ghost" icon aria-label="Día siguiente" disabled={isToday} onClick={() => prefs.setSelectedDate(addDays(prefs.selectedDate, 1))}>
              ›
            </Button>
            {!isToday && (
              <Button size="sm" onClick={() => prefs.setSelectedDate(today)}>
                Hoy
              </Button>
            )}
          </div>
        )}
        <Button variant="ghost" icon aria-label="Abrir bloc de notas" title="Notas rápidas" onClick={abrirNotas}>
          <NotebookPen size={18} />
        </Button>
        <Button variant="ghost" icon aria-label="Ajustes" onClick={onSettings}>
          <SettingsIcon size={18} />
        </Button>
      </div>
    </header>
  );
}

function DemoBanner(): ReactNode {
  const meta = useMeta();
  const invalidate = useInvalidate();
  const toast = useToast();
  const clear = useMutation({
    mutationFn: () => api.del('/demo'),
    onSuccess: () => {
      invalidate('settings', ...Object.keys(meta.data?.demoCounts ?? {}));
      toast.show('Datos de demostración eliminados. Tus datos reales se conservan.', 'success');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const demoTotal = Object.values(meta.data?.demoCounts ?? {}).reduce((a, b) => a + b, 0);
  if (!demoTotal) return null;
  return (
    <div className="demo-banner" role="note">
      <p>
        <strong>Modo demostración.</strong> Estás viendo datos de ejemplo marcados como <em>Demo</em>. No son reales: ni noticias, ni correos, ni saldos. Las
        integraciones externas siguen sin conectar.
      </p>
      <Button
        size="sm"
        variant="danger"
        loading={clear.isPending}
        onClick={() => {
          if (window.confirm('¿Borrar todos los datos de demostración? Tus datos reales no se tocan.')) clear.mutate();
        }}
      >
        Borrar datos demo
      </Button>
    </div>
  );
}

function LogoutButton() {
  const auth = useAuthStatus();
  const qc = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSuccess: () => {
      qc.clear();
      void qc.invalidateQueries({ queryKey: ['auth'] });
    },
  });
  if (!auth.data?.configured || !auth.data.authenticated) return null;
  return (
    <button type="button" className="rail-link" onClick={() => logout.mutate()} disabled={logout.isPending} aria-label="Cerrar sesión" data-tip="Cerrar sesión">
      <LogOut size={18} aria-hidden />
      <span className="rail-label">Cerrar sesión</span>
    </button>
  );
}
