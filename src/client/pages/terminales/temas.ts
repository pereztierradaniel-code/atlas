// Temas de la app de terminales (decisión 21): Symvibe por defecto y Atlas azul como segundo.
// Cada tema da las variables CSS de la interfaz y los colores de xterm.js. Para añadir un tema basta
// con sumar una entrada a TEMAS. La elección se guarda solo en este navegador (comodidad, no dato).

import type { ITheme } from '@xterm/xterm';

export type TemaId = 'symvibe' | 'atlas';

export interface Tema {
  id: TemaId;
  nombre: string;
  descripcion: string;
  vars: Record<string, string>;
  xterm: ITheme;
}

export const TEMAS: readonly Tema[] = [
  {
    id: 'symvibe',
    nombre: 'Symvibe',
    descripcion: 'Marrón casi negro, crema y naranja.',
    vars: {
      '--tm-bg': '#14110E',
      '--tm-bg2': '#17130F',
      '--tm-panel': '#1A1512',
      '--tm-panel-hi': '#211B16',
      '--tm-tx': '#F1E9DD',
      '--tm-mu': 'rgba(241, 233, 221, 0.62)',
      '--tm-faint': 'rgba(241, 233, 221, 0.40)',
      '--tm-line': 'rgba(241, 233, 221, 0.10)',
      '--tm-line-hi': 'rgba(241, 233, 221, 0.16)',
      '--tm-ac': '#FF6B3D',
      '--tm-btn': '#FF8038',
      '--tm-btn-tx': '#14110E',
      '--tm-ac-soft': 'rgba(255, 107, 61, 0.14)',
      '--tm-ac2': '#FFB37A',
      '--tm-ok': '#9BC28A',
      '--tm-warn': '#FFC24C',
      '--tm-err': '#C8442E',
      '--tm-term-bg': '#100D0B',
    },
    xterm: {
      background: '#100D0B',
      foreground: '#F1E9DD',
      cursor: '#FF8038',
      cursorAccent: '#100D0B',
      selectionBackground: 'rgba(255, 107, 61, 0.30)',
      black: '#1A1512',
      red: '#E0603F',
      green: '#9BC28A',
      yellow: '#FFC24C',
      blue: '#8AA8C8',
      magenta: '#D69AB8',
      cyan: '#7FC4B8',
      white: '#E6DCCD',
      brightBlack: '#6E6359',
      brightRed: '#FF6B3D',
      brightGreen: '#B5D9A4',
      brightYellow: '#FFD580',
      brightBlue: '#A9C3DE',
      brightMagenta: '#E8B6CF',
      brightCyan: '#A0DCD1',
      brightWhite: '#F6F0E7',
    },
  },
  {
    id: 'atlas',
    nombre: 'Atlas azul',
    descripcion: 'Azul noche y cian, como la pantalla de Atlas.',
    vars: {
      '--tm-bg': '#0a1224',
      '--tm-bg2': '#0c162b',
      '--tm-panel': '#0f1b33',
      '--tm-panel-hi': '#13223f',
      '--tm-tx': '#e6f0ff',
      '--tm-mu': 'rgba(230, 240, 255, 0.62)',
      '--tm-faint': 'rgba(230, 240, 255, 0.40)',
      '--tm-line': 'rgba(56, 189, 248, 0.14)',
      '--tm-line-hi': 'rgba(56, 189, 248, 0.28)',
      '--tm-ac': '#38bdf8',
      '--tm-btn': '#38bdf8',
      '--tm-btn-tx': '#06101f',
      '--tm-ac-soft': 'rgba(56, 189, 248, 0.14)',
      '--tm-ac2': '#818cf8',
      '--tm-ok': '#5eead4',
      '--tm-warn': '#fbbf24',
      '--tm-err': '#f87171',
      '--tm-term-bg': '#070e1c',
    },
    xterm: {
      background: '#070e1c',
      foreground: '#e6f0ff',
      cursor: '#38bdf8',
      cursorAccent: '#070e1c',
      selectionBackground: 'rgba(56, 189, 248, 0.30)',
      black: '#0f1b33',
      red: '#f87171',
      green: '#5eead4',
      yellow: '#fbbf24',
      blue: '#60a5fa',
      magenta: '#c4b5fd',
      cyan: '#38bdf8',
      white: '#dbe7fb',
      brightBlack: '#4b5d80',
      brightRed: '#fca5a5',
      brightGreen: '#99f6e4',
      brightYellow: '#fde68a',
      brightBlue: '#93c5fd',
      brightMagenta: '#ddd6fe',
      brightCyan: '#7dd3fc',
      brightWhite: '#f8fbff',
    },
  },
];

export const TEMA_POR_DEFECTO: TemaId = 'symvibe';

export function normalizarTema(v: unknown): TemaId {
  return TEMAS.some((t) => t.id === v) ? (v as TemaId) : TEMA_POR_DEFECTO;
}

export function temaPorId(id: TemaId): Tema {
  return TEMAS.find((t) => t.id === id) ?? TEMAS[0]!;
}

const CLAVE = 'terminales.tema';

export function leerTema(): TemaId {
  try {
    return normalizarTema(window.localStorage.getItem(CLAVE));
  } catch {
    return TEMA_POR_DEFECTO;
  }
}

export function guardarTema(id: TemaId): void {
  try {
    window.localStorage.setItem(CLAVE, id);
  } catch {
    /* sin almacenamiento: el tema dura hasta recargar */
  }
}
