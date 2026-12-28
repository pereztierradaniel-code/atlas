// Detección del estado de una terminal viva a partir de lo que se ve en su pantalla (xterm sin pantalla)
// y de cuánto hace que pintó algo. Solo se miran las últimas líneas visibles: un aviso antiguo que ya
// subió no cuenta. Los textos salen de las pantallas reales vistas en el paso 1 (Claude, Codex, OpenCode).

import type { ProviderId, TerminalStatus } from '@shared/terminales';

/** Silencio a partir del cual se considera que la CLI espera a Dani. */
export const SILENCIO_MS = 1500;
/** Líneas del final de la pantalla que se miran. */
const LINEAS_MIRADAS = 14;

/** Pantallas que piden permiso o una confirmación antes de seguir (decisión 6: la app avisa). */
const PERMISO: Record<ProviderId, RegExp[]> = {
  claude: [
    /Do you want to (proceed|make this edit|create|delete|run|allow|fetch|use)/i,
    /Would you like to proceed\?/i, // aprobar un plan
    /Do you trust the files in this folder/i,
    /Yes, I trust this folder/i,
    /Is this a project you (created|trust)/i,
    /New MCP server found/i,
    /Yes, and don't ask again/i,
  ],
  codex: [
    /Would you like to (run the following command|make the following edits|allow)/i,
    /Allow command\?/i,
    /Do you trust the contents of this directory/i,
    /allow Codex to work in this folder/i,
    /Trust all and continue/i,
    /Continue without trusting/i,
    /Yes, proceed/i,
  ],
  // «Free limit reached»: ventana de cupo gratis agotado (bloquea la terminal hasta pulsar dismiss).
  opencode: [/Permission required/i, /Allow (once|always)/i, /Free limit reached/i],
  powershell: [],
};

/** Indicadores de «trabajando»: la CLI está ocupada aunque no pinte nada nuevo. */
const TRABAJANDO: Record<ProviderId, RegExp[]> = {
  claude: [/esc to interrupt/i],
  codex: [/esc to interrupt/i],
  opencode: [/esc (to )?interrupt/i],
  powershell: [],
};

export type EstadoVivo = Extract<TerminalStatus, 'activa' | 'esperando' | 'permiso'>;

export function ultimasLineas(pantalla: string[], n = LINEAS_MIRADAS): string {
  const llenas = pantalla.map((l) => l.trimEnd());
  while (llenas.length && llenas[llenas.length - 1] === '') llenas.pop();
  return llenas.slice(-n).join('\n');
}

export function detectarEstado(proveedor: ProviderId, pantalla: string[], msDesdeSalida: number): EstadoVivo {
  const texto = ultimasLineas(pantalla);
  if (PERMISO[proveedor].some((r) => r.test(texto))) return 'permiso';
  if (TRABAJANDO[proveedor].some((r) => r.test(texto))) return 'activa';
  return msDesdeSalida >= SILENCIO_MS ? 'esperando' : 'activa';
}

/** Mini vista del nodo (decisión 16): las últimas líneas con texto, sin espacios sobrantes. */
export function vistaCorta(pantalla: string[], n = 4): string[] {
  return pantalla
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '')
    .slice(-n)
    .map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l));
}
