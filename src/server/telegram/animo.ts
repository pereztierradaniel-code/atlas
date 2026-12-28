// Pregunta de ánimo y energía por Telegram (rediseño 2026-12, DISENO §5.2).
// A las 10, 15 y 21 h (Madrid) manda una pregunta con cinco caras; después pide la energía.
// Una sola vez por franja, nunca insiste; los botones caducan a la hora. Respeta el silencio nocturno.

import { ENERGY_SCALE, MOOD_SCALE, MOOD_SLOTS, MOOD_VENTANA_MIN, slotQueToca, type MoodSlot } from '@shared/logic/mood';
import type { AppContext } from '../context';
import { getMood, saveMood } from '../mood';
import { esDeNoche } from './silencio';

export type LlamarTg = (metodo: string, params: Record<string, unknown>) => Promise<unknown>;

const CLAVE = 'telegram.animo';
const NOMBRE_FRANJA: Record<MoodSlot, string> = { '10': 'de la mañana', '15': 'de la tarde', '21': 'de la noche' };
const MAX_GUARDADAS = 12;

type Enviadas = Record<string, number>; // "YYYY-MM-DD|slot" → ms en que se preguntó

export class AnimoTelegram {
  constructor(
    private readonly ctx: AppContext,
    private readonly llamar: LlamarTg,
  ) {}

  private enviadas(): Enviadas {
    const v = this.ctx.kv.get<Enviadas>(CLAVE);
    return v && typeof v === 'object' ? v : {};
  }

  /** Pregunta si toca una franja que aún no se ha preguntado ni apuntado. */
  async revisar(): Promise<void> {
    const now = this.ctx.now();
    const tz = this.ctx.timeZone();
    if (esDeNoche(now, tz)) return;
    const toca = slotQueToca(now, tz);
    if (!toca) return;
    const clave = `${toca.date}|${toca.slot}`;
    const enviadas = this.enviadas();
    if (enviadas[clave] || getMood(this.ctx, toca.date, toca.slot)) return;
    // Se apunta antes de enviar: si el envío falla, no se reintenta (no insistir).
    const nuevas = Object.entries({ ...enviadas, [clave]: now.getTime() }).sort((a, b) => a[1] - b[1]).slice(-MAX_GUARDADAS);
    this.ctx.kv.set(CLAVE, Object.fromEntries(nuevas));
    const d = toca.date.replaceAll('-', '');
    await this.llamar('sendMessage', {
      text: `¿Qué tal el ánimo ${NOMBRE_FRANJA[toca.slot]}?`,
      reply_markup: { inline_keyboard: [MOOD_SCALE.map((m) => ({ text: `${m.cara} ${m.t}`, callback_data: `a:m:${d}:${toca.slot}:${m.v}` }))] },
    });
  }

  /** Botón pulsado («a:m:fecha:franja:ánimo» o «a:e:fecha:franja:ánimo:energía»). Devuelve el texto corto de respuesta. */
  async boton(data: string, messageId: number | null): Promise<string> {
    const m = /^a:(m|e):(\d{8}):(\d{2}):([1-5])(?::([1-5]))?$/.exec(data);
    if (!m || (m[1] === 'e') !== !!m[5] || !(MOOD_SLOTS as readonly string[]).includes(m[3]!)) return 'Botón no válido.';
    const date = `${m[2]!.slice(0, 4)}-${m[2]!.slice(4, 6)}-${m[2]!.slice(6)}`;
    const slot = m[3] as MoodSlot;
    const enviada = this.enviadas()[`${date}|${slot}`];
    if (!enviada || this.ctx.now().getTime() - enviada > MOOD_VENTANA_MIN * 60_000) {
      if (messageId != null) await this.llamar('editMessageText', { message_id: messageId, text: 'Esta pregunta caducó. Si quieres, apúntalo en la web (Salud › Ánimo).' });
      return 'Esta pregunta caducó.';
    }
    const mood = Number(m[4]);
    const cara = MOOD_SCALE[mood - 1]!;
    if (m[1] === 'm') {
      if (messageId != null) {
        await this.llamar('editMessageText', {
          message_id: messageId,
          text: `Ánimo: ${cara.cara} ${cara.t}. ¿Y la energía?`,
          reply_markup: { inline_keyboard: [ENERGY_SCALE.map((t, i) => ({ text: `${'▮'.repeat(i + 1)} ${t}`, callback_data: `a:e:${m[2]}:${slot}:${mood}:${i + 1}` }))] },
        });
      }
      return '¿Y la energía?';
    }
    const energy = Number(m[5]);
    if (getMood(this.ctx, date, slot)?.origin === 'web') {
      if (messageId != null) await this.llamar('editMessageText', { message_id: messageId, text: 'Ya lo habías apuntado en la web; lo dejo como está.' });
      return 'Ya estaba apuntado en la web.';
    }
    saveMood(this.ctx, { date, slot, mood, energy, origin: 'telegram' });
    if (messageId != null) {
      await this.llamar('editMessageText', { message_id: messageId, text: `Apuntado: ánimo ${cara.cara} ${cara.t}, energía ${ENERGY_SCALE[energy - 1]}.` });
    }
    return 'Apuntado.';
  }
}
