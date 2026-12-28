// Envio de mensajes por la API de bots de Telegram. El token nunca se imprime ni se
// guarda: se lee del entorno o del canal de Telegram de Claude (~/.claude/channels/telegram).

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ocultarToken } from './api';

const TOKEN_SHAPE = /\b\d{6,}:[A-Za-z0-9_-]{30,}\b/;
const MAX_LEN = 4000; // el limite de Telegram es 4096

export interface TelegramTarget {
  token: string;
  chatId: string;
}

const channelDir = () => process.env.TELEGRAM_CHANNEL_DIR ?? join(homedir(), '.claude', 'channels', 'telegram');

/** Token y chat de destino; null si falta alguno. */
export function resolveTelegram(): TelegramTarget | null {
  let token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  let chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const dir = channelDir();
  if (!token) {
    const file = join(dir, '.env');
    if (existsSync(file)) token = TOKEN_SHAPE.exec(readFileSync(file, 'utf8'))?.[0];
  }
  if (!chatId) {
    const file = join(dir, 'access.json');
    if (existsSync(file)) {
      try {
        const allow = (JSON.parse(readFileSync(file, 'utf8')) as { allowFrom?: unknown[] }).allowFrom;
        if (allow?.length === 1) chatId = String(allow[0]);
      } catch {
        /* archivo ilegible: se trata como ausente */
      }
    }
  }
  return token && chatId ? { token, chatId } : null;
}

type Entorno = Record<string, string | undefined>;

/**
 * Bot propio de Atlas (TELEGRAM_ATLAS_BOT_TOKEN y TELEGRAM_ATLAS_CHAT_ID en .env). Es distinto del bot
 * del plugin de Telegram de Claude: así la puerta de Atlas no compite con él por getUpdates.
 * null si falta algo o el chat id no es el de un chat privado (número positivo).
 */
export function resolveAtlasBot(env: Entorno = process.env): TelegramTarget | null {
  const token = env.TELEGRAM_ATLAS_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_ATLAS_CHAT_ID?.trim();
  // Solo chat privado (id positivo): en un grupo cualquiera podría dar órdenes o aprobar permisos.
  if (!token || !chatId || !/^\d{1,20}$/.test(chatId)) return null;
  return { token, chatId };
}

/** Destino de resúmenes y avisos: el bot de Atlas y, si no está configurado, el antiguo como reserva. */
export function resolveAvisos(env: Entorno = process.env, antiguo: () => TelegramTarget | null = resolveTelegram): TelegramTarget | null {
  return resolveAtlasBot(env) ?? antiguo();
}

/** Envia un texto plano. Lanza un Error cuyo mensaje nunca contiene el token. */
export async function sendTelegram(text: string, target: TelegramTarget, fetchImpl: typeof fetch = fetch): Promise<void> {
  const body = text.length > MAX_LEN ? text.slice(0, MAX_LEN - 1) + '…' : text;
  let res: Response;
  try {
    res = await fetchImpl(`https://api.telegram.org/bot${target.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: target.chatId, text: body, disable_web_page_preview: true }),
      // Sin límite, una conexión colgada bloquearía para siempre los reintentos de la cola.
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new Error('No se pudo contactar con Telegram: ' + ocultarToken(String((err as Error).message), target.token));
  }
  if (!res.ok) {
    const info = (await res.json().catch(() => ({}))) as { description?: string };
    throw new Error(`Telegram rechazó el mensaje (${res.status}): ${ocultarToken(String(info.description ?? 'sin detalle'), target.token).slice(0, 200)}`);
  }
}
