import { Calendar, FileText, Folder, Globe, Lock, Mail, Music, Search, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AtlasVoiceStatus } from '@shared/voice';
import { usePrivacy, type PrivacySettings } from './privacy';
import { THEMES, THEME_IDS, type AtlasTheme } from './theme';
import type { WakeState } from './useWakeWord';
import type { VoiceSettings } from './voiceSettings';
import { mockFavorites, mockSearchable, type MockApp } from './mock';

const ICONS: Record<string, typeof Globe> = {
  chrome: Globe,
  mail: Mail,
  calendar: Calendar,
  serato: Music,
  files: Folder,
};

function iconFor(app: MockApp) {
  const hit = ICONS[app.id];
  if (hit) return hit;
  return app.kind === 'archivo' ? FileText : app.kind === 'carpeta' ? Folder : Globe;
}

interface AtlasShell {
  apps: () => Promise<MockApp[]>;
  search: (q: string) => Promise<MockApp[]>;
  launch: (id: string) => Promise<boolean>;
  /** Logo real (data URL PNG) que da Windows para esa app, archivo o carpeta; null si no hay. */
  icon?: (id: string) => Promise<string | null>;
}
const shell = (): AtlasShell | undefined => (window as unknown as { atlasShell?: AtlasShell }).atlasShell;

/** Logos ya pedidos (también los que no existen, como null), para no volver a preguntar a Electron. */
const logoCache = new Map<string, string | null>();

function useAppLogo(id: string): string | null {
  const [url, setUrl] = useState<string | null>(() => logoCache.get(id) ?? null);
  useEffect(() => {
    if (logoCache.has(id)) {
      setUrl(logoCache.get(id) ?? null);
      return;
    }
    const get = shell()?.icon;
    if (!get) return;
    let alive = true;
    get(id).then(
      (u) => {
        const ok = typeof u === 'string' && u.startsWith('data:image/') ? u : null;
        logoCache.set(id, ok);
        if (alive) setUrl(ok);
      },
      () => logoCache.set(id, null),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  return url;
}

/** Logo real de la app a color; si Windows no da ninguno, el icono de línea del tema. */
function AppGlyph({ app }: { app: MockApp }) {
  const url = useAppLogo(app.id);
  if (url) return <img className="at-logo" src={url} alt="" draggable={false} />;
  const Icon = iconFor(app);
  return <Icon className="at-logo-line" aria-hidden="true" />;
}

/** Favoritos por defecto en la app de escritorio: las primeras coincidencias de esta lista. */
const FAV_HINTS = ['chrome', 'serato', 'telegram', 'steam', 'spotify', 'code', 'explorador', 'file explorer', 'discord', 'obsidian'];
function pickFavorites(apps: MockApp[]): MockApp[] {
  const out: MockApp[] = [];
  for (const h of FAV_HINTS) {
    const hit = apps.find((a) => a.kind === 'app' && a.name.toLowerCase().includes(h) && !out.includes(a));
    if (hit) out.push(hit);
  }
  for (const a of apps) if (out.length < 5 && !out.includes(a)) out.push(a);
  return out.slice(0, 5);
}

const HIDE_OPTIONS: { key: Exclude<keyof PrivacySettings, 'on'>; label: string; example: string }[] = [
  { key: 'money', label: 'Saldo y gastos', example: '***,** €' },
  { key: 'items', label: 'Tareas y eventos', example: '•••••' },
  { key: 'chat', label: 'Chat', example: 'borroso' },
  { key: 'names', label: 'Proyectos y agentes', example: '•••••' },
];

/** Interfaz del núcleo: sigue bloqueada (este rediseño no la toca). */
const CORES = [
  { id: 'cerebro', label: 'Cerebro', active: true },
  { id: 'esfera', label: 'Esfera', active: false },
  { id: 'red', label: 'Red', active: false },
];

function LockedChoices({ title, items }: { title: string; items: { id: string; label: string; active: boolean }[] }) {
  return (
    <>
      <h2 className="at-label">
        {title}
        <em>Próximamente</em>
      </h2>
      <div className="at-choices" role="radiogroup" aria-label={title}>
        {items.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={o.active}
            disabled={!o.active}
            className={`at-choice${o.active ? ' on' : ''}`}
            title={o.active ? 'En uso' : 'Se activará al terminar el proyecto'}
          >
            <span>{o.label}</span>
            {!o.active && <Lock aria-hidden="true" />}
          </button>
        ))}
      </div>
    </>
  );
}

/** Estilo de la interfaz: los tres temas, al instante y guardado en este equipo. */
function ThemeChoices({ theme, onTheme }: { theme: AtlasTheme; onTheme: (t: AtlasTheme) => void }) {
  return (
    <>
      <h2 className="at-label">Estilo</h2>
      <div className="at-choices" role="radiogroup" aria-label="Estilo de la interfaz">
        {THEME_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={theme === id}
            className={`at-choice${theme === id ? ' on' : ''}`}
            style={{ ['--c' as string]: THEMES[id].ac }}
            onClick={() => onTheme(id)}
          >
            <i aria-hidden="true" />
            <span>{THEMES[id].label}</span>
          </button>
        ))}
      </div>
    </>
  );
}

// Abanico: 5 apps en arco hacia arriba desde la barra de acciones (px/10 sobre 1920×1080, como la maqueta).
const FAN_POS: [number, number][] = [
  [-0.6, -9],
  [5.2, -12.4],
  [11.6, -13.6],
  [18, -12.4],
  [23.8, -9],
];
const rem = (n: number) => `calc(var(--r) * ${n})`;

export interface AppFanVoice {
  settings: VoiceSettings;
  set: (patch: Partial<VoiceSettings>) => void;
  status: AtlasVoiceStatus | null;
  wake: WakeState;
}

const WAKE_TEXT: Record<WakeState, string> = { off: 'Apagada', loading: 'Cargando…', on: 'Escuchando «Atlas»', error: 'No se pudo activar' };

export interface AppFanProps {
  onLaunch?: (app: MockApp) => void;
  voice?: AppFanVoice;
  theme: AtlasTheme;
  onTheme: (t: AtlasTheme) => void;
}

/**
 * Botón Ajustes (primero de la barra de acciones): abre a la vez el abanico de 5 favoritos y el lanzador con sus ajustes.
 * Segundo clic o Escape: cierra. Se pinta dentro de la barra de acciones de la columna izquierda.
 */
export function AppFan({ onLaunch, voice, theme, onTheme }: AppFanProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [settingsView, setSettingsView] = useState(false);
  const privacy = usePrivacy();
  const [favorites, setFavorites] = useState<MockApp[]>(mockFavorites);
  const [found, setFound] = useState<MockApp[] | null>(null);
  const launch = (app: MockApp) => {
    void shell()?.launch(app.id);
    onLaunch?.(app);
  };

  // En la app de escritorio los favoritos y la busqueda son reales (menu Inicio, Steam, archivos).
  useEffect(() => {
    void shell()
      ?.apps()
      .then((apps) => apps.length && setFavorites(pickFavorites(apps)), () => undefined);
  }, []);
  useEffect(() => {
    const sh = shell();
    if (!sh) return;
    const id = setTimeout(() => void sh.search(q).then(setFound, () => setFound([])), 200);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const results = useMemo(() => {
    if (shell()) return (found ?? []).slice(0, 6);
    const t = q.trim().toLowerCase();
    return (t ? mockSearchable.filter((a) => a.name.toLowerCase().includes(t)) : mockSearchable).slice(0, 6);
  }, [q, found]);

  return (
    <>
      <button
        type="button"
        className={`at-dock-btn${open ? ' open' : ''}`}
        aria-label="Ajustes y lanzador"
        aria-expanded={open}
        title="Ajustes y lanzador"
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal aria-hidden="true" />
        <span>Ajustes</span>
      </button>
      {favorites.map((app, i) => {
        const [x, y] = FAN_POS[i] ?? [0, 0];
        return (
          <button
            key={app.id}
            type="button"
            className={`at-fav${open ? ' open' : ''}`}
            style={{ ['--x' as string]: rem(x), ['--y' as string]: rem(y), transitionDelay: open ? `${i * 0.03}s` : '0s' }}
            aria-label={app.name}
            title={app.name}
            tabIndex={open ? 0 : -1}
            aria-hidden={!open}
            onClick={() => launch(app)}
          >
            <span className="at-fav-ring" aria-hidden="true" />
            <span className="at-fav-disc">
              <AppGlyph app={app} />
            </span>
            <span className="at-fav-name" aria-hidden="true">
              {app.name}
            </span>
          </button>
        );
      })}

      {open && (
        <div className="at-panel at-search" role="dialog" aria-label="Lanzador y ajustes">
          <h2 className="at-label">
            <i>07</i>
            {settingsView ? 'Ajustes de Atlas' : 'Lanzador'}
            <button type="button" className="at-link" onClick={() => setSettingsView((v) => !v)}>
              {settingsView ? 'Volver a buscar' : 'Ajustes de Atlas'}
            </button>
          </h2>
          {settingsView ? (
            <div className="at-settings">
              <label className="at-switch">
                <input type="checkbox" checked={privacy.settings.on} onChange={(e) => privacy.set({ on: e.target.checked })} />
                <span>Modo oculto</span>
                <em>Ctrl+Mayús+H</em>
              </label>
              <h2 className="at-label">Qué tapa el modo oculto</h2>
              {HIDE_OPTIONS.map((o) => (
                <label key={o.key} className="at-switch sub">
                  <input type="checkbox" checked={privacy.settings[o.key]} onChange={(e) => privacy.set({ [o.key]: e.target.checked })} />
                  <span>{o.label}</span>
                  <em>{o.example}</em>
                </label>
              ))}
              {voice && (
                <>
                  <h2 className="at-label">Voz</h2>
                  {voice.status && !voice.status.stt && <p className="at-note">Falta instalar la voz: npm run voice:setup</p>}
                  <label className="at-switch">
                    <input type="checkbox" checked={!voice.settings.muted} disabled={!voice.status?.tts} onChange={(e) => voice.set({ muted: !e.target.checked })} />
                    <span>Responder en voz alta</span>
                    <em>Solo si le hablas</em>
                  </label>
                  <label className="at-switch">
                    <input type="checkbox" checked={voice.settings.wake} disabled={!voice.status?.wake} onChange={(e) => voice.set({ wake: e.target.checked })} />
                    <span>Palabra «Atlas»</span>
                    <em>{voice.settings.wake ? WAKE_TEXT[voice.wake] : 'Micro: Ctrl+Espacio'}</em>
                  </label>
                </>
              )}
              <ThemeChoices theme={theme} onTheme={onTheme} />
              <LockedChoices title="Interfaz del núcleo" items={CORES} />
            </div>
          ) : (
            <>
              <div className="at-search-input">
                <Search aria-hidden="true" />
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar apps, archivos y carpetas…" aria-label="Buscar apps, archivos y carpetas" />
              </div>
              {results.map((app) => (
                <button key={app.id} type="button" className="at-result" onClick={() => launch(app)}>
                  <span className="at-logo-tile">
                    <AppGlyph app={app} />
                  </span>
                  <span>{app.name}</span>
                  <em>{app.kind}</em>
                </button>
              ))}
              {results.length === 0 && <p className="at-empty">Sin resultados</p>}
              <ThemeChoices theme={theme} onTheme={onTheme} />
            </>
          )}
        </div>
      )}
    </>
  );
}
