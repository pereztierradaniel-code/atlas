// Preferencias efectivas (zona horaria, moneda, idioma) y formateadores.
// La zona horaria configurada manda; si no hay, se usa la del navegador y se indica.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { resolveTimeZone, todayIn, toDateStr, toTimeStr, zonedToUtc, type DateStr } from '@shared/time';
import type { Settings } from '@shared/types';
import { useSettings } from './data';

export interface Prefs {
  settings: Settings;
  tz: string;
  tzIsConfigured: boolean;
  today: () => DateStr;
  /** Fecha seleccionada en el encabezado para los modulos diarios. */
  selectedDate: DateStr;
  setSelectedDate: (d: DateStr) => void;
  money: (n: number, opts?: { sign?: boolean; compact?: boolean }) => string;
  number: (n: number, digits?: number) => string;
  pct: (n: number | null) => string;
  dateLong: (d: DateStr) => string;
  dateShort: (d: DateStr) => string;
  time: (iso: string) => string;
  dateOf: (iso: string) => DateStr;
  relative: (iso: string) => string;
  toIso: (date: DateStr, time: string) => string;
}

const PrefsContext = createContext<Prefs | null>(null);

const FALLBACK: Settings = { userName: 'Dani', currency: 'EUR', locale: 'es-ES', timeZone: null, location: null, activeProjectId: null };

export function PrefsProvider({ children }: { children: ReactNode }) {
  const { data } = useSettings();
  const settings = data ?? FALLBACK;
  const tz = resolveTimeZone(settings.timeZone);
  const [selected, setSelected] = useState<DateStr | null>(null);
  // Recalcula 'hoy' cada minuto para que el cambio de dia se refleje sin recargar.
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    const id = window.setInterval(() => setMinute(Math.floor(Date.now() / 60_000)), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const value = useMemo<Prefs>(() => {
    const loc = settings.locale || 'es-ES';
    const moneyFmt = new Intl.NumberFormat(loc, { style: 'currency', currency: settings.currency || 'EUR' });
    const moneyCompact = new Intl.NumberFormat(loc, { style: 'currency', currency: settings.currency || 'EUR', notation: 'compact', maximumFractionDigits: 1 });
    const longFmt = new Intl.DateTimeFormat(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const shortFmt = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const rel = new Intl.RelativeTimeFormat(loc, { numeric: 'auto' });
    const today = () => todayIn(tz);
    return {
      settings,
      tz,
      tzIsConfigured: Boolean(settings.timeZone),
      today,
      selectedDate: selected ?? today(),
      setSelectedDate: setSelected,
      money: (n, o = {}) => {
        const s = (o.compact ? moneyCompact : moneyFmt).format(n);
        return o.sign && n > 0 ? `+${s}` : s;
      },
      number: (n, digits = 0) => new Intl.NumberFormat(loc, { maximumFractionDigits: digits }).format(n),
      pct: (n) => (n === null || !Number.isFinite(n) ? '—' : `${new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }).format(n)} %`),
      dateLong: (d) => longFmt.format(new Date(`${d}T12:00:00Z`)),
      dateShort: (d) => shortFmt.format(new Date(`${d}T12:00:00Z`)),
      time: (iso) => toTimeStr(new Date(iso), tz),
      dateOf: (iso) => toDateStr(new Date(iso), tz),
      relative: (iso) => {
        const diffMin = (Date.parse(iso) - Date.now()) / 60_000;
        if (Math.abs(diffMin) < 60) return rel.format(Math.round(diffMin), 'minute');
        if (Math.abs(diffMin) < 60 * 24) return rel.format(Math.round(diffMin / 60), 'hour');
        return rel.format(Math.round(diffMin / 1440), 'day');
      },
      toIso: (date, time) => zonedToUtc(date, time, tz).toISOString(),
    };
  }, [settings, tz, selected, minute]);

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): Prefs {
  const p = useContext(PrefsContext);
  if (!p) throw new Error('usePrefs fuera de PrefsProvider');
  return p;
}
