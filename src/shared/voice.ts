// Logica de voz de Atlas compartida entre servidor y pantalla (sin dependencias).

export interface AtlasVoiceStatus {
  /** Whisper instalado (voz a texto). */
  stt: boolean;
  /** Piper instalado (voz de Atlas). */
  tts: boolean;
  /** Modelo de la palabra «Atlas» instalado. */
  wake: boolean;
}

// Frases que Whisper se inventa con silencio o ruido (vienen de subtitulos de videos).
const HALLUCINATIONS = [
  /subt[ií]tulos? (realizados|creados|hechos) por.*$/i,
  /amara\.org/i,
  /¡?suscr[ií]bete.*$/i,
  /gracias por (ver|mirar)( el v[ií]deo)?\.?/i,
  /^\s*(m[uú]sica|aplausos|risas|silencio)\s*$/i,
];

/** Limpia la salida de Whisper: quita marcas como [BLANK_AUDIO] o (música) y frases inventadas. */
export function cleanTranscript(raw: string): string {
  let t = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const re of HALLUCINATIONS) t = t.replace(re, ' ').trim();
  t = t.replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : '';
}

/**
 * Convierte una respuesta en Markdown en texto para leer en voz alta: sin simbolos, sin codigo
 * ni direcciones, y corta en una frase si es muy larga (el resto queda escrito en el chat).
 */
export function speakableText(md: string, max = 600): string {
  let t = md
    .replace(/```[\s\S]*?```/g, ' Te dejo el código en el chat. ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' el enlace ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, ' ')
    .replace(/\|/g, ', ')
    .replace(/(\*\*|__|\*|_|~~|>)/g, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.(\s*\.)+/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  t = end > max * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
  return `${t} El resto te lo dejo escrito.`;
}

/**
 * Parte el texto en trozos para pedir la voz frase a frase: el primero es corto para que Atlas
 * empiece a hablar enseguida mientras se genera el resto.
 */
export function splitForSpeech(text: string, first = 90, max = 240): string[] {
  const sentences = text.match(/[^.!?…]+[.!?…]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    const limit = out.length === 0 ? first : max;
    if (cur && cur.length + s.length + 1 > limit) {
      out.push(cur);
      cur = s;
    } else {
      cur = cur ? `${cur} ${s}` : s;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** true si en lo oido aparece la palabra «Atlas» (sin importar mayusculas ni tildes). */
export function heardWakeWord(text: string): boolean {
  const t = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  return /(^|[^a-z])atlas([^a-z]|$)/.test(t);
}

/** Comprueba que un archivo es WAV PCM de 16 bits (lo unico que acepta el servidor). */
export function isPcm16Wav(buf: Uint8Array): boolean {
  if (buf.length < 44) return false;
  const str = (o: number) => String.fromCharCode(buf[o]!, buf[o + 1]!, buf[o + 2]!, buf[o + 3]!);
  const u16 = (o: number) => buf[o]! | (buf[o + 1]! << 8);
  return str(0) === 'RIFF' && str(8) === 'WAVE' && str(12) === 'fmt ' && u16(20) === 1 && u16(34) === 16;
}
