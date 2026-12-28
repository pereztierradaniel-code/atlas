import { useCallback, useEffect, useState } from 'react';

/** Temas de Atlas: casi negro + un solo color secundario (DISENO.md, punto 2). */
export type AtlasTheme = 'azul' | 'verde' | 'rojo';

/** Estado del núcleo, igual que `data-state` en `<main>`. */
export type AtlasStatus = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface ThemePalette {
  label: string;
  bg: string;
  pn: string;
  /** Secundario: líneas, iconos, acentos y brillo. */
  ac: string;
  /** Secundario claro: cifras, nodos cercanos, texto destacado. */
  hi: string;
  tx: string;
  ok: string;
  bad: string;
  warn: string;
}

export const THEMES: Record<AtlasTheme, ThemePalette> = {
  azul: { label: 'Negro y azul', bg: '#03060c', pn: '#070e1a', ac: '#2e9bff', hi: '#a8d8ff', tx: '#dce9f7', ok: '#4fe3c1', bad: '#ff5468', warn: '#ffc857' },
  verde: { label: 'Negro y verde', bg: '#020705', pn: '#06120c', ac: '#2dfc8e', hi: '#b9ffd9', tx: '#dff5e8', ok: '#b9ffd9', bad: '#ff5468', warn: '#ffc857' },
  rojo: { label: 'Negro y rojo', bg: '#070304', pn: '#14080b', ac: '#ff3347', hi: '#ffb0b8', tx: '#f7e4e6', ok: '#4fe3c1', bad: '#ff9f1c', warn: '#ffc857' },
};

export const THEME_IDS = Object.keys(THEMES) as AtlasTheme[];
export const DEFAULT_THEME: AtlasTheme = 'azul';
const KEY = 'atlas.theme';

export function normalizeTheme(raw: unknown): AtlasTheme {
  return typeof raw === 'string' && (THEME_IDS as string[]).includes(raw) ? (raw as AtlasTheme) : DEFAULT_THEME;
}

function load(): AtlasTheme {
  try {
    return normalizeTheme(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/** Tema elegido en este equipo; se guarda junto al resto de ajustes de Atlas. */
export function useAtlasTheme() {
  const [theme, setThemeState] = useState<AtlasTheme>(load);
  useEffect(() => {
    try {
      window.localStorage.setItem(KEY, theme);
    } catch {
      /* sin almacenamiento: funciona igual, solo no se recuerda */
    }
  }, [theme]);
  const setTheme = useCallback((t: AtlasTheme) => setThemeState(normalizeTheme(t)), []);
  return { theme, setTheme };
}
