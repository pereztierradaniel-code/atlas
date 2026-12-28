// Uso del plan de Claude (ventanas de 5 h y 7 días) para la barra de tokens. Lo lee del archivo que deja el
// puente de Telegram (~/.claude/channels/telegram/puente/limite.json). Solo se devuelven porcentajes y horas
// de reinicio: nada más del archivo sale al navegador.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { UsoPlan, VentanaPlan } from '@shared/terminales';

export function rutaLimitePorDefecto(): string {
  return join(homedir(), '.claude', 'channels', 'telegram', 'puente', 'limite.json');
}

function ventana(v: unknown, ahora: number): VentanaPlan | null {
  if (!v || typeof v !== 'object') return null;
  const { used_percentage: pct, resets_at: reinicio } = v as { used_percentage?: unknown; resets_at?: unknown };
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return null;
  const ms = typeof reinicio === 'number' && Number.isFinite(reinicio) ? reinicio * 1000 : null;
  // Si la ventana ya se reinició, el porcentaje guardado es viejo: no se sabe el actual.
  if (ms !== null && ms <= ahora) return { porcentaje: null, reinicio: null };
  return { porcentaje: Math.max(0, Math.min(100, Math.round(pct))), reinicio: ms !== null ? new Date(ms).toISOString() : null };
}

export function leerUsoPlan(ruta: string = rutaLimitePorDefecto(), ahora: number = Date.now()): UsoPlan | null {
  let j: { ts?: unknown; rate_limits?: { five_hour?: unknown; seven_day?: unknown } };
  try {
    j = JSON.parse(readFileSync(ruta, 'utf8'));
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  const ts = typeof j.ts === 'number' && Number.isFinite(j.ts) ? new Date(j.ts).toISOString() : null;
  return {
    actualizado: ts,
    cincoHoras: ventana(j.rate_limits?.five_hour, ahora),
    sieteDias: ventana(j.rate_limits?.seven_day, ahora),
  };
}
