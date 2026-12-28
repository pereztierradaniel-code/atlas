import { useCallback, useEffect, useState } from 'react';

/** Ajustes de voz de este equipo. */
export interface VoiceSettings {
  /** Escuchar la palabra «Atlas» para empezar a hablar. */
  wake: boolean;
  /** No leer respuestas en voz alta. */
  muted: boolean;
}

export const DEFAULT_VOICE: VoiceSettings = { wake: false, muted: false };
const KEY = 'atlas.voice';

export function normalizeVoice(raw: unknown): VoiceSettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    wake: typeof r.wake === 'boolean' ? r.wake : DEFAULT_VOICE.wake,
    muted: typeof r.muted === 'boolean' ? r.muted : DEFAULT_VOICE.muted,
  };
}

function load(): VoiceSettings {
  try {
    return normalizeVoice(JSON.parse(window.localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_VOICE;
  }
}

export function useVoiceSettings() {
  const [settings, setSettings] = useState<VoiceSettings>(load);
  useEffect(() => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* sin almacenamiento: funciona igual, solo no se recuerda */
    }
  }, [settings]);
  const set = useCallback((patch: Partial<VoiceSettings>) => setSettings((s) => ({ ...s, ...patch })), []);
  return { settings, set };
}

/** true si la tecla es el atajo del micro (Ctrl+Espacio). */
export const isMicShortcut = (e: Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'code'>) =>
  e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.code === 'Space';
