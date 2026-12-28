// Horas de silencio de Telegram: de 23:00 a 09:00 solo salen permisos y reuniones. Lo demás se
// guarda y llega junto a las 09:00; lo que lleve demasiado tiempo esperando se descarta.

import { randomUUID } from 'node:crypto';
import { toTimeStr } from '@shared/time';
import type { AppContext } from '../context';

export const NOCHE_DESDE = '23:00';
export const NOCHE_HASTA = '09:00';
/** Un aviso guardado más tiempo que esto ya no interesa (con margen: el PC puede dormir toda la noche). */
const CADUCA_MS = 36 * 60 * 60_000;
const MAX_COLA = 30;
const CLAVE = 'telegram.cola';

export function esDeNoche(now: Date, timeZone: string): boolean {
  const hora = toTimeStr(now, timeZone);
  return hora >= NOCHE_DESDE || hora < NOCHE_HASTA;
}

export interface OpcionesEnvio {
  /** Permisos: salen a cualquier hora. */
  urgente?: boolean;
}

export type EnviarTelegram = (texto: string, opciones?: OpcionesEnvio) => Promise<void>;

interface Guardado {
  id: string;
  at: number;
  texto: string;
}

export function crearEnvioConSilencio(ctx: AppContext, enviarYa: (texto: string) => Promise<void>) {
  const leer = (): Guardado[] => {
    const v = ctx.kv.get<Guardado[]>(CLAVE);
    return Array.isArray(v) ? v : [];
  };
  let vaciando = false;

  const guardar = (texto: string, at: number) => ctx.kv.set(CLAVE, [...leer(), { id: randomUUID(), at, texto }].slice(-MAX_COLA));

  const enviar: EnviarTelegram = async (texto, opciones) => {
    const now = ctx.now();
    // Un permiso urgente que no sale ya no sirve minutos después: el error llega a quien lo mandó.
    if (opciones?.urgente) return enviarYa(texto);
    if (esDeNoche(now, ctx.timeZone())) return guardar(texto, now.getTime());
    try {
      await enviarYa(texto);
    } catch (err) {
      // Sin red (o Telegram caído): se guarda y `vaciar` lo reintenta, en vez de perderse.
      console.error('[telegram] aviso guardado para reintentar:', (err as Error).message);
      guardar(texto, now.getTime());
    }
  };

  /** Manda lo guardado si ya es de día. Si el envío falla, la cola se conserva. */
  const vaciar = async (): Promise<void> => {
    const now = ctx.now();
    if (vaciando || esDeNoche(now, ctx.timeZone())) return;
    const cola = leer();
    if (!cola.length) return;
    vaciando = true;
    try {
      const vivos = cola.filter((g) => now.getTime() - g.at < CADUCA_MS);
      if (vivos.length) await enviarYa(vivos.map((g) => g.texto).join('\n'));
      const tratados = new Set(cola.map((g) => g.id));
      ctx.kv.set(CLAVE, leer().filter((g) => !tratados.has(g.id)));
    } finally {
      vaciando = false;
    }
  };

  return { enviar, vaciar };
}
