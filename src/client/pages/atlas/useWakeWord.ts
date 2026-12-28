import { useEffect, useRef, useState } from 'react';
import { heardWakeWord } from '@shared/voice';

export type WakeState = 'off' | 'loading' | 'on' | 'error';

type VoskModel = Awaited<ReturnType<(typeof import('vosk-browser'))['createModel']>>;
let modelPromise: Promise<VoskModel> | null = null;

/** El modelo (~40 MB) se carga una sola vez y solo si activas la palabra «Atlas». */
function loadModel(): Promise<VoskModel> {
  modelPromise ??= import('vosk-browser')
    .then((vosk) => vosk.createModel(`${window.location.origin}/api/atlas/voice/wake-model`, -1))
    .catch((e: unknown) => {
      modelPromise = null;
      throw e;
    });
  return modelPromise;
}

/**
 * Escucha la palabra «Atlas» en local (Vosk con una gramatica de una sola palabra: gasta poco).
 * Solo funciona con `active` (activado en Ajustes, Atlas en reposo y ventana visible: en modo juego
 * Atlas se oculta y el micro se suelta).
 */
export function useWakeWord(active: boolean, onWake: () => void): WakeState {
  const [state, setState] = useState<WakeState>('off');
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden);
  const onWakeRef = useRef(onWake);
  onWakeRef.current = onWake;

  useEffect(() => {
    const onVis = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const on = active && visible;
  useEffect(() => {
    if (!on) {
      setState((s) => (s === 'error' ? s : 'off'));
      return;
    }
    let cancelled = false;
    let cleanup = () => undefined as void;
    setState('loading');
    void (async () => {
      try {
        const model = await loadModel();
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const ctx = new AudioContext();
        const rec = new model.KaldiRecognizer(ctx.sampleRate, JSON.stringify(['atlas', '[unk]']));
        let fired = false;
        const check = (text: string) => {
          if (!fired && heardWakeWord(text)) {
            fired = true;
            onWakeRef.current();
          }
        };
        rec.on('partialresult', (m) => 'result' in m && check((m.result as { partial?: string }).partial ?? ''));
        rec.on('result', (m) => 'result' in m && check((m.result as { text?: string }).text ?? ''));
        const source = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        proc.onaudioprocess = (e) => {
          try {
            rec.acceptWaveform(e.inputBuffer);
          } catch {
            /* bloque perdido: no pasa nada */
          }
        };
        source.connect(proc);
        proc.connect(ctx.destination);
        cleanup = () => {
          proc.onaudioprocess = null;
          source.disconnect();
          proc.disconnect();
          rec.remove();
          stream.getTracks().forEach((t) => t.stop());
          void ctx.close();
        };
        setState('on');
      } catch {
        if (!cancelled) setState('error');
      }
    })();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [on]);

  return state;
}
