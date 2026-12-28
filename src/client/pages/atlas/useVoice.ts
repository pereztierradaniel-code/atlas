import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { speakableText, splitForSpeech, type AtlasVoiceStatus } from '@shared/voice';
import { Endpointer, downsample, encodeWav16, levelFromFloat } from './voiceAudio';

export type VoicePhase = 'idle' | 'listening' | 'transcribing' | 'speaking';

const HEADERS = { 'X-Personal-OS': '1' };

async function apiError(res: Response): Promise<Error> {
  const j = (await res.json().catch(() => null)) as { error?: string } | null;
  return new Error(j?.error ?? `Error ${res.status}`);
}

/**
 * Voz de Atlas: escucha con el micro (para sola cuando te callas), manda el audio a Whisper y lee
 * respuestas con Piper. Escribe el volumen real en `levelRef` (micro al escuchar, voz de Atlas al
 * hablar): la onda y el nucleo nunca se animan con datos falsos.
 */
export function useVoice(levelRef: MutableRefObject<number>, onTranscript: (text: string) => void) {
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<AtlasVoiceStatus | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const stopRecRef = useRef<((send: boolean) => void) | null>(null);
  const startingRef = useRef(false);
  const aliveRef = useRef(true);
  const speakIdRef = useRef(0);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  useEffect(() => {
    void fetch('/api/atlas/voice', { headers: HEADERS })
      .then((r) => (r.ok ? (r.json() as Promise<AtlasVoiceStatus>) : null))
      .then(setStatus, () => setStatus(null));
  }, []);

  // Los errores se ven unos segundos en el estado del nucleo.
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 5000);
    return () => clearTimeout(id);
  }, [error]);

  const audio = useCallback(async () => {
    const ctx = ctxRef.current ?? new AudioContext();
    ctxRef.current = ctx;
    if (ctx.state === 'suspended') await ctx.resume();
    return ctx;
  }, []);

  const stopSpeaking = useCallback(() => {
    speakIdRef.current++;
    try {
      sourceRef.current?.stop();
    } catch {
      /* ya parado */
    }
    sourceRef.current = null;
    levelRef.current = 0;
    setPhase((p) => (p === 'speaking' ? 'idle' : p));
  }, [levelRef]);

  const transcribe = useCallback(async (wav: ArrayBuffer) => {
    setPhase('transcribing');
    try {
      const res = await fetch('/api/atlas/voice/stt', { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'audio/wav' }, body: wav });
      if (!res.ok) throw await apiError(res);
      const { text } = (await res.json()) as { text: string };
      if (text) onTranscriptRef.current(text);
      else setError('No te he entendido');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPhase((p) => (p === 'transcribing' ? 'idle' : p));
    }
  }, []);

  const startListening = useCallback(async () => {
    // Reservado antes del primer await: dos pulsaciones rapidas no abren dos micros.
    if (stopRecRef.current || startingRef.current) return;
    startingRef.current = true;
    stopSpeaking();
    setError(null);
    let stream: MediaStream;
    let ctx: AudioContext;
    try {
      ctx = await audio();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError('No puedo usar el micrófono');
      return;
    } finally {
      startingRef.current = false;
    }
    if (!aliveRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const source = ctx.createMediaStreamSource(stream);
    // ScriptProcessor basta aqui (un solo canal, bloques de ~85 ms) y no necesita archivos aparte.
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    const chunks: Float32Array[] = [];
    const ep = new Endpointer();
    const rate = ctx.sampleRate;
    const blockMs = (4096 / rate) * 1000;

    const stop = (send: boolean) => {
      if (stopRecRef.current !== stop) return;
      stopRecRef.current = null;
      proc.onaudioprocess = null;
      source.disconnect();
      proc.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      levelRef.current = 0;
      if (send && ep.heardSpeech && chunks.length) {
        const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
        let off = 0;
        for (const c of chunks) {
          all.set(c, off);
          off += c.length;
        }
        void transcribe(encodeWav16(downsample(all, rate)));
      } else {
        setPhase('idle');
      }
    };
    proc.onaudioprocess = (e) => {
      const data = new Float32Array(e.inputBuffer.getChannelData(0));
      chunks.push(data);
      const level = levelFromFloat(data);
      levelRef.current = level;
      const r = ep.feed(level, blockMs);
      if (r !== 'listening') stop(r === 'done');
    };
    source.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    stopRecRef.current = stop;
    setPhase('listening');
  }, [audio, levelRef, stopSpeaking, transcribe]);

  /** Pulsar el micro: empieza a escuchar, o termina la frase ya si estaba escuchando. */
  const toggle = useCallback(() => {
    if (stopRecRef.current) stopRecRef.current(true);
    else void startListening();
  }, [startListening]);

  /** Lee un texto en voz alta frase a frase (pide la siguiente mientras suena la anterior). */
  const speak = useCallback(
    async (text: string) => {
      if (!status?.tts) return;
      // Si ya estas hablando otra vez, Atlas no lee (se grabaria a si mismo).
      if (stopRecRef.current || startingRef.current) return;
      const parts = splitForSpeech(speakableText(text));
      if (!parts.length) return;
      stopSpeaking();
      const id = ++speakIdRef.current;
      let ctx: AudioContext;
      try {
        ctx = await audio();
      } catch {
        return;
      }
      const fetchPart = async (t: string) => {
        const res = await fetch('/api/atlas/voice/tts', { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }) });
        if (!res.ok) throw await apiError(res);
        return ctx.decodeAudioData(await res.arrayBuffer());
      };
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.connect(ctx.destination);
      const buf = new Float32Array(analyser.fftSize);
      let raf = 0;
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        levelRef.current = levelFromFloat(buf);
        raf = requestAnimationFrame(tick);
      };
      try {
        const prefetch = (t: string) => {
          const p = fetchPart(t);
          p.catch(() => undefined); // si se corta antes, que no quede un error suelto
          return p;
        };
        let next = prefetch(parts[0]!);
        for (let i = 0; i < parts.length; i++) {
          const audioBuf = await next;
          if (speakIdRef.current !== id) return;
          if (i + 1 < parts.length) next = prefetch(parts[i + 1]!);
          const src = ctx.createBufferSource();
          src.buffer = audioBuf;
          src.connect(analyser);
          sourceRef.current = src;
          if (i === 0) {
            setPhase('speaking');
            tick();
          }
          await new Promise<void>((res) => {
            src.onended = () => res();
            src.start();
          });
          if (speakIdRef.current !== id) return;
        }
      } catch (e) {
        if (speakIdRef.current === id) setError((e as Error).message);
      } finally {
        cancelAnimationFrame(raf);
        analyser.disconnect();
        if (speakIdRef.current === id) {
          sourceRef.current = null;
          levelRef.current = 0;
          setPhase((p) => (p === 'speaking' ? 'idle' : p));
        }
      }
    },
    [audio, levelRef, status, stopSpeaking],
  );

  useEffect(
    () => {
      aliveRef.current = true; // (React en modo estricto monta dos veces)
      return () => {
        aliveRef.current = false;
        stopRecRef.current?.(false);
        speakIdRef.current++;
        void ctxRef.current?.close();
        ctxRef.current = null;
      };
    },
    [],
  );

  return { phase, error, status, toggle, startListening, speak, stopSpeaking };
}
