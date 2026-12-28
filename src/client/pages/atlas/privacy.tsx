import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

/** Modo oculto: tapa informacion sensible por si alguien mira la tele. Cada tipo se activa por separado. */
export interface PrivacySettings {
  on: boolean;
  money: boolean;
  items: boolean;
  chat: boolean;
  names: boolean;
}

export const DEFAULT_PRIVACY: PrivacySettings = { on: false, money: true, items: true, chat: true, names: true };
const KEY = 'atlas.privacy';

export function normalizePrivacy(raw: unknown): PrivacySettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const flag = (k: keyof PrivacySettings) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : DEFAULT_PRIVACY[k]);
  return { on: flag('on'), money: flag('money'), items: flag('items'), chat: flag('chat'), names: flag('names') };
}

/** Cada cifra pasa a `*` y se conservan puntos, comas y el simbolo: 1.248,30 € -> *.***,** € */
export const maskMoney = (s: string) => s.replace(/\d/g, '*');
/** Un texto tapado no revela ni su longitud. */
export const maskText = () => '•••••';

interface PrivacyCtx {
  settings: PrivacySettings;
  set: (patch: Partial<PrivacySettings>) => void;
  /** Dinero: cifras o `***,** €`. */
  money: (s: string) => string;
  /** Titulos de tareas y eventos. */
  item: (s: string) => string;
  /** Nombres de proyectos y agentes y lo que hacen. */
  name: (s: string) => string;
  /** true si hay que difuminar el contenido del chat. */
  hideChat: boolean;
  /** true si hay que difuminar graficas de dinero. */
  hideMoney: boolean;
}

const Ctx = createContext<PrivacyCtx | null>(null);

function load(): PrivacySettings {
  try {
    return normalizePrivacy(JSON.parse(window.localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_PRIVACY;
  }
}

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<PrivacySettings>(load);
  const set = useCallback((patch: Partial<PrivacySettings>) => setSettings((s) => ({ ...s, ...patch })), []);

  useEffect(() => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* sin almacenamiento: funciona igual, solo no se recuerda */
    }
  }, [settings]);

  // Ctrl+Mayus+H activa o desactiva el modo oculto desde cualquier sitio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setSettings((s) => ({ ...s, on: !s.on }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const value = useMemo<PrivacyCtx>(
    () => ({
      settings,
      set,
      money: (s) => (settings.on && settings.money ? maskMoney(s) : s),
      item: (s) => (settings.on && settings.items ? maskText() : s),
      name: (s) => (settings.on && settings.names ? maskText() : s),
      hideChat: settings.on && settings.chat,
      hideMoney: settings.on && settings.money,
    }),
    [settings, set],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const OFF: PrivacyCtx = {
  settings: DEFAULT_PRIVACY,
  set: () => undefined,
  money: (s) => s,
  item: (s) => s,
  name: (s) => s,
  hideChat: false,
  hideMoney: false,
};

export const usePrivacy = (): PrivacyCtx => useContext(Ctx) ?? OFF;
