import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CALLER_FIX, INVOKER_FIX, patchVoskBundle } from '../scripts/vite-vosk-noeval';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { VoiceBusyError, audioCtxFor, wavSeconds, type VoiceBackend } from '../src/server/voice/voice';
import { cleanTranscript, heardWakeWord, isPcm16Wav, speakableText, splitForSpeech } from '../src/shared/voice';
import { Endpointer, downsample, encodeWav16, levelFromFloat, replyAfterLastUser } from '../src/client/pages/atlas/voiceAudio';

describe('texto de voz', () => {
  it('limpia marcas y frases inventadas de Whisper', () => {
    expect(cleanTranscript(' [BLANK_AUDIO] ')).toBe('');
    expect(cleanTranscript('(música)')).toBe('');
    expect(cleanTranscript('Subtítulos realizados por la comunidad de Amara.org')).toBe('');
    expect(cleanTranscript(' ¿Qué tengo hoy?  [risas]\n')).toBe('¿Qué tengo hoy?');
    expect(cleanTranscript('...')).toBe('');
  });

  it('convierte Markdown en texto para leer', () => {
    const md = '## Hoy\n- **Reunión** a las 10\n- Ver [informe](https://x.y/z)\n\n```ts\nconst a = 1;\n```\nMira https://ejemplo.com';
    const t = speakableText(md);
    expect(t).not.toMatch(/[#*`[\]]|https?:/);
    expect(t).toContain('Reunión a las 10');
    expect(t).toContain('Ver informe');
    expect(t).toContain('Te dejo el código en el chat');
    expect(t).toContain('el enlace');
  });

  it('corta en una frase las respuestas largas', () => {
    const long = Array.from({ length: 40 }, (_, i) => `Frase número ${i}.`).join(' ');
    const t = speakableText(long, 200);
    expect(t.length).toBeLessThan(260);
    expect(t).toMatch(/\. El resto te lo dejo escrito\.$/);
  });

  it('parte la respuesta en trozos con el primero corto', () => {
    const parts = splitForSpeech('Hola Dani. Hoy tienes tres tareas. La primera es larga y tiene muchas palabras para leer. ¿Quieres más?', 30, 80);
    expect(parts[0]).toBe('Hola Dani.');
    expect(parts.join(' ')).toBe('Hola Dani. Hoy tienes tres tareas. La primera es larga y tiene muchas palabras para leer. ¿Quieres más?');
    expect(parts.every((p, i) => p.length <= (i === 0 ? 30 : 80) || !p.includes('. '))).toBe(true);
    expect(splitForSpeech('')).toEqual([]);
  });

  it('ajusta el contexto de Whisper a lo que dura la frase', () => {
    expect(audioCtxFor(1)).toBe(256);
    expect(audioCtxFor(5.5)).toBe(403);
    expect(audioCtxFor(60)).toBe(1500);
    expect(wavSeconds(44 + 32000 * 2)).toBe(2);
  });

  it('reconoce la palabra Atlas', () => {
    expect(heardWakeWord('atlas')).toBe(true);
    expect(heardWakeWord('Oye ÁTLAS, ¿qué hora es?')).toBe(true);
    expect(heardWakeWord('atlantico')).toBe(false);
    expect(heardWakeWord('[unk]')).toBe(false);
  });
});

describe('audio grabado', () => {
  it('codifica WAV de 16 bits que el servidor acepta', () => {
    const wav = new Uint8Array(encodeWav16(new Float32Array([0, 0.5, -0.5, 1, -1])));
    expect(wav.length).toBe(44 + 10);
    expect(isPcm16Wav(wav)).toBe(true);
    const v = new DataView(wav.buffer);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getInt16(44 + 6, true)).toBe(32767);
    expect(v.getInt16(44 + 8, true)).toBe(-32768);
    expect(isPcm16Wav(new Uint8Array(10))).toBe(false);
  });

  it('reduce a 16 kHz', () => {
    const out = downsample(new Float32Array(48000).fill(0.25), 48000);
    expect(out.length).toBe(16000);
    expect(out[100]).toBeCloseTo(0.25);
    expect(levelFromFloat(new Float32Array(10))).toBe(0);
  });

  it('da la frase por terminada tras un silencio', () => {
    const e = new Endpointer({ speechLevel: 0.1, silenceMs: 500, noSpeechMs: 2000, maxMs: 10_000 });
    expect(e.feed(0.01, 100)).toBe('listening');
    for (let i = 0; i < 5; i++) expect(e.feed(0.3, 100)).toBe('listening');
    expect(e.feed(0.01, 300)).toBe('listening');
    expect(e.feed(0.01, 300)).toBe('done');
  });

  it('deja de escuchar si no hablas', () => {
    const e = new Endpointer({ speechLevel: 0.1, silenceMs: 500, noSpeechMs: 1000, maxMs: 10_000 });
    expect(e.feed(0.01, 600)).toBe('listening');
    expect(e.feed(0.01, 600)).toBe('nothing');
  });

  it('lee solo la respuesta a tu último mensaje', () => {
    const m = [
      { from: 'user', text: 'antes' },
      { from: 'atlas', text: 'vieja' },
      { from: 'user', text: 'hola' },
      { from: 'atlas', text: 'Miro.' },
      { from: 'tool', text: 'Lee nota' },
      { from: 'atlas', text: 'Listo.' },
    ];
    expect(replyAfterLastUser(m)).toBe('Miro.\n\nListo.');
    expect(replyAfterLastUser([{ from: 'atlas', text: 'x' }])).toBe('');
  });
});

describe('detector de «Atlas» sin eval', () => {
  it('quita new Function del worker real de vosk-browser y sigue siendo JavaScript válido', () => {
    const code = readFileSync(join('node_modules', 'vosk-browser', 'dist', 'vosk.js'), 'utf8');
    const out = patchVoskBundle(code);
    const worker = Buffer.from(/createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'/.exec(out)![1]!, 'base64').toString('utf8');
    expect(worker).not.toMatch(/new Function|new_\(Function/);
    expect(() => new Function(worker)).not.toThrow(); // solo comprueba la sintaxis
  });

  it('el invocador sin eval llama igual que el original', () => {
    const fn = new Function('throwBindingError', 'runDestructors', `${INVOKER_FIX}; return craftInvokerFunction;`)((m: string) => {
      throw new Error(m);
    }, () => undefined) as (...a: unknown[]) => (...a: unknown[]) => unknown;
    const int = { name: 'int', toWireType: (_d: unknown, v: number) => v * 10, fromWireType: (v: number) => v + 1, destructorFunction: null };
    const invoke = fn('suma', [int, null, int, int], null, (target: (a: number, b: number) => number, a: number, b: number) => target(a, b), (a: number, b: number) => a + b);
    expect(invoke(1, 2)).toBe(31);
    expect(() => invoke(1)).toThrow(/expected 2 args/);
  });

  it('el llamador de métodos sin eval lee los argumentos y llama al método', () => {
    const added: unknown[] = [];
    const types = [
      { isVoid: false, toWireType: (_d: unknown, v: string) => `<${v}>` },
      { readValueFromPointer: (p: number) => p * 2, argPackAdvance: 8 },
      { readValueFromPointer: (p: number) => p * 2, argPackAdvance: 8, deleteObject: () => added.push('borrado') },
    ];
    const get = new Function('__emval_lookupTypes', '__emval_addMethodCaller', `${CALLER_FIX}; return __emval_get_method_caller;`)(
      () => types,
      (c: unknown) => added.push(c) - 1,
    ) as (n: number, t: number) => number;
    expect(get(3, 0)).toBe(0);
    const caller = added[0] as (h: object, n: string, d: unknown, a: number) => unknown;
    expect(caller({ junta: (a: number, b: number) => `${a}-${b}` }, 'junta', null, 1)).toBe('<2-18>');
    expect(added).toContain('borrado');
  });
});

describe('rutas de voz', () => {
  let ctx: AppContext;
  beforeEach(() => {
    ctx = createContext(loadConfig({ databasePath: ':memory:' }));
  });
  const H = { 'x-personal-os': '1', host: '127.0.0.1:4310' };

  function fakeVoice(over: Partial<VoiceBackend> = {}): VoiceBackend {
    return {
      status: () => ({ stt: true, tts: true, wake: false }),
      transcribe: async () => 'hola atlas',
      speak: async () => new Uint8Array([82, 73, 70, 70]),
      wakeModelPath: () => null,
      ...over,
    };
  }

  it('transcribe WAV y rechaza otra cosa', async () => {
    const app = createApp(ctx, { ai: null, voice: fakeVoice() });
    const wav = new Uint8Array(encodeWav16(new Float32Array(1600)));
    const ok = await app.request('/api/atlas/voice/stt', { method: 'POST', headers: { ...H, 'content-type': 'audio/wav' }, body: wav });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ text: 'hola atlas' });
    const bad = await app.request('/api/atlas/voice/stt', { method: 'POST', headers: { ...H, 'content-type': 'audio/wav' }, body: new Uint8Array(100) });
    expect(bad.status).toBe(400);
  });

  it('exige la cabecera anti-CSRF', async () => {
    const app = createApp(ctx, { ai: null, voice: fakeVoice() });
    const r = await app.request('/api/atlas/voice/tts', { method: 'POST', headers: { host: H.host, 'content-type': 'application/json' }, body: '{"text":"hola"}' });
    expect(r.status).toBe(403);
  });

  it('devuelve la voz como WAV y avisa si está ocupado', async () => {
    let busy = false;
    const app = createApp(ctx, {
      ai: null,
      voice: fakeVoice({
        speak: async () => {
          if (busy) throw new VoiceBusyError();
          return new Uint8Array([1, 2, 3]);
        },
      }),
    });
    const post = (body: unknown) => app.request('/api/atlas/voice/tts', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const r = await post({ text: 'Hola, Dani' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('audio/wav');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect((await post({ text: '' })).status).toBe(400);
    busy = true;
    expect((await post({ text: 'otra' })).status).toBe(409);
  });

  it('informa de lo instalado y del modelo de la palabra', async () => {
    const app = createApp(ctx, { ai: null, voice: fakeVoice() });
    expect(await (await app.request('/api/atlas/voice', { headers: H })).json()).toEqual({ stt: true, tts: true, wake: false });
    expect((await app.request('/api/atlas/voice/wake-model', { headers: H })).status).toBe(404);
  });
});
