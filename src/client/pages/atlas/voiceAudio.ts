// Partes puras de la voz en la pantalla: preparar el audio grabado y decidir cuando parar.

export const STT_RATE = 16_000;

/** Reduce la frecuencia de muestreo promediando (Whisper quiere 16 kHz mono). */
export function downsample(input: Float32Array, fromRate: number, toRate = STT_RATE): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j]!;
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

/** WAV PCM 16 bits mono. */
export function encodeWav16(samples: Float32Array, rate = STT_RATE): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const text = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

/** Volumen 0..1 de un bloque de muestras float (-1..1). */
export function levelFromFloat(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.min(1, Math.sqrt(sum / samples.length) * 4);
}

export interface EndpointOptions {
  /** Volumen a partir del cual cuenta como voz. */
  speechLevel: number;
  /** Silencio tras hablar que da la frase por terminada. */
  silenceMs: number;
  /** Si no se oye nada en este tiempo, se deja de escuchar. */
  noSpeechMs: number;
  /** Tope de una frase. */
  maxMs: number;
}

export const ENDPOINT_DEFAULTS: EndpointOptions = { speechLevel: 0.08, silenceMs: 1300, noSpeechMs: 7000, maxMs: 30_000 };

export type EndpointResult = 'listening' | 'done' | 'nothing';

/** Decide cuando has terminado de hablar a partir del volumen de cada bloque. */
export class Endpointer {
  private elapsed = 0;
  private quiet = 0;
  private speechMs = 0;
  constructor(private readonly opts: EndpointOptions = ENDPOINT_DEFAULTS) {}

  get heardSpeech(): boolean {
    return this.speechMs >= 250;
  }

  feed(level: number, ms: number): EndpointResult {
    this.elapsed += ms;
    if (level >= this.opts.speechLevel) {
      this.speechMs += ms;
      this.quiet = 0;
    } else {
      this.quiet += ms;
    }
    if (this.elapsed >= this.opts.maxMs) return this.heardSpeech ? 'done' : 'nothing';
    if (!this.heardSpeech) return this.elapsed >= this.opts.noSpeechMs ? 'nothing' : 'listening';
    return this.quiet >= this.opts.silenceMs ? 'done' : 'listening';
  }
}

/** Texto de la respuesta de Atlas a tu ultimo mensaje (lo que se lee en voz alta). */
export function replyAfterLastUser(messages: readonly { from: string; text: string }[]): string {
  let i = messages.length - 1;
  const parts: string[] = [];
  for (; i >= 0 && messages[i]!.from !== 'user'; i--) if (messages[i]!.from === 'atlas') parts.unshift(messages[i]!.text);
  return i >= 0 ? parts.join('\n\n').trim() : '';
}
