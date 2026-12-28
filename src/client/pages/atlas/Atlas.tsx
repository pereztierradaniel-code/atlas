import { lazy, Suspense, useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { AtlasVoiceStatus } from '@shared/voice';
import './atlas.css';
import './business/pase.css';
import { AppFan } from './AppFan';
import { BrainCore } from './BrainCore';
import { HudRing } from './HudRing';
import { Island } from './Island';
import { FpsText, LeftColumn, type FpsSink } from './LeftColumn';
import { abrirNota, abrirOficina, avisosParaDecir, avisoVisto, notasParaAbrir } from './oficinaLink';
import { abrirTerminales } from '../terminales/terminalesLink';
import { initialChat, mockSistema, type ChatMsg } from './mock';
import { DashGlass } from './DashGlass';
import { openPersonalOS, RightColumn } from './RightColumn';
import { useAtlasTheme, type AtlasStatus } from './theme';
import { TopBar, fmtNum } from './TopBar';
import { textoMotor } from './format';
import { useBrainStats, useSistema } from './useDatos';
import { PrivacyProvider } from './privacy';
import { useAtlasChat, engineCoreStatus } from './useAtlasChat';
import { useAtlasData } from './useAtlasData';
import { useVoice, type VoicePhase } from './useVoice';
import { usePaseBusiness } from './business/usePaseBusiness';
import { useWakeWord } from './useWakeWord';
import { isMicShortcut, useVoiceSettings } from './voiceSettings';
import { replyAfterLastUser } from './voiceAudio';

// businessOS (segunda sección) se carga al ir a entrar por primera vez: su núcleo 3D no pesa en el arranque de Atlas.
const cargarBusiness = () => import('./business/BusinessOS');
const BusinessOS = lazy(() => cargarBusiness().then((m) => ({ default: m.BusinessOS })));

type Status = AtlasStatus;
const STATUS_TEXT: Record<Status, string> = {
  idle: 'En reposo',
  listening: 'Escuchando',
  thinking: 'Pensando',
  speaking: 'Hablando',
};

/** Lo que muestra el nucleo: la voz manda sobre el motor (transcribiendo cuenta como «Pensando»). */
export function coreStatus(phase: VoicePhase, engine: 'idle' | 'thinking'): Status {
  if (phase === 'listening') return 'listening';
  if (phase === 'speaking') return 'speaking';
  if (phase === 'transcribing') return 'thinking';
  return engine;
}

/** Fila «Voz» del panel Núcleo. */
function voiceRow(phase: VoicePhase, status: AtlasVoiceStatus | null): string {
  if (phase === 'listening') return 'Escuchando';
  if (phase === 'transcribing') return 'Transcribiendo';
  if (phase === 'speaking') return 'Hablando';
  if (!status) return 'Sin conexión';
  return status.stt ? 'Micro listo' : 'Sin instalar';
}

function AtlasScreen() {
  const { data, toggleTask } = useAtlasData();
  const cerebro = useBrainStats();
  const sistema = useSistema();
  const brain = cerebro === 'error' ? undefined : cerebro;
  const levelRef = useRef(0);
  const chat = useAtlasChat();
  const voiceSettings = useVoiceSettings();
  const [pulse, setPulse] = useState(0);
  // Al abrir Atlas el cerebro está en espera; se enciende al primer mensaje, voz o clic en el núcleo.
  const [awake, setAwake] = useState(false);
  const wakeUp = useCallback(() => setAwake(true), []);
  // Cada vez que se oculta la ventana (o la pestaña), vuelve a la espera: al abrirla de nuevo se enciende otra vez.
  useEffect(() => {
    const onVis = () => document.visibilityState === 'hidden' && setAwake(false);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  // Personal OS en la capa de cristal (crece desde el panel del dashboard).
  const [glass, setGlass] = useState<{ open: boolean; from: DOMRect | null }>({ open: false, from: null });
  const openGlass = useCallback((from: DOMRect) => setGlass({ open: true, from }), []);
  const closeGlass = useCallback(() => setGlass((g) => ({ ...g, open: false })), []);
  // Destello rojo por cada aviso nuevo (de la oficina o de las terminales).
  const [flash, setFlash] = useState(0);
  const fpsSink = useRef<FpsSink>(new Set()).current;
  const onFps = useCallback((n: number) => fpsSink.forEach((f) => f(n)), [fpsSink]);
  const [stats, setStats] = useState<{ nodes: number; links: number } | null>(null);
  const showFps = typeof window !== 'undefined' && window.location.search.includes('fps');
  const { theme, setTheme } = useAtlasTheme();
  // Paso de página a businessOS: arrastre desde el borde izquierdo, dos dedos, Ctrl+→ / Ctrl+←.
  const mainRef = useRef<HTMLElement>(null);
  const hazRef = useRef<HTMLDivElement>(null);
  const pase = usePaseBusiness(mainRef, hazRef);
  const [bosMontado, setBosMontado] = useState(false);
  // Se prepara en un rato libre tras abrir Atlas (código y shaders), para que la primera entrada sea fluida.
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    const id = window.setTimeout(() => {
      if (w.requestIdleCallback) w.requestIdleCallback(() => setBosMontado(true), { timeout: 4000 });
      else setBosMontado(true);
    }, 3500);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (pase.vista !== 'atlas') {
      setBosMontado(true);
      setGlass((g) => (g.open ? { ...g, open: false } : g));
    }
  }, [pase.vista]);
  const chooseTheme = useCallback(
    // La onda del cambio de tema la lanza BrainCore al recibir el tema nuevo.
    (t: typeof theme) => setTheme(t),
    [setTheme],
  );
  const onToggleTask = useCallback(
    (id: string, done: boolean) => {
      wakeUp();
      setPulse((n) => n + 1);
      toggleTask(id, done);
    },
    [toggleTask, wakeUp],
  );

  const { send } = chat;
  const onSubmit = useCallback(
    (text: string) => {
      wakeUp();
      setPulse((n) => n + 1);
      void send(text);
    },
    [send, wakeUp],
  );

  // Si le hablas por voz, Atlas contesta tambien en voz alta (cuando termina su turno).
  const voiceTurn = useRef<'none' | 'sent' | 'busy'>('none');
  const voiceText = useRef('');
  const onTranscript = useCallback(
    (text: string) => {
      voiceTurn.current = 'sent';
      voiceText.current = text.trim();
      onSubmit(text);
    },
    [onSubmit],
  );
  const voice = useVoice(levelRef, onTranscript);
  const { speak, stopSpeaking, toggle: toggleMic, startListening } = voice;
  const muted = voiceSettings.settings.muted;

  useEffect(() => {
    if (voiceTurn.current === 'sent' && chat.busy) voiceTurn.current = 'busy';
    else if (voiceTurn.current === 'busy' && !chat.busy) {
      voiceTurn.current = 'none';
      // Solo si tu ultimo mensaje es el que dijiste por voz (si aquel envio fallo, no se lee otro).
      const msgs = chat.state?.messages ?? [];
      const lastUser = [...msgs].reverse().find((m) => m.from === 'user');
      const reply = lastUser?.text.trim() === voiceText.current ? replyAfterLastUser(msgs) : '';
      if (reply && !muted) void speak(reply);
    }
  }, [chat.busy, chat.state, muted, speak]);
  useEffect(() => {
    if (muted) stopSpeaking();
  }, [muted, stopSpeaking]);

  // Ctrl+Espacio: hablar / terminar la frase. Escape: que Atlas se calle.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isMicShortcut(e)) {
        e.preventDefault();
        setAwake(true);
        toggleMic();
      } else if (e.key === 'Escape') stopSpeaking();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleMic, stopSpeaking]);

  // Palabra «Atlas»: solo en reposo, con el motor libre y si esta activada en Ajustes.
  const wake = useWakeWord(
    voiceSettings.settings.wake && !!voice.status?.wake && voice.phase === 'idle' && !chat.busy,
    () => {
      wakeUp();
      setPulse((n) => n + 1);
      void startListening();
    },
  );

  // Al empezar a oír voz real, una onda; las siguientes las lanza BrainCore con `level` (solo con sonido real).
  const audible = voice.phase === 'listening' || voice.phase === 'speaking';
  useEffect(() => {
    if (!audible) return;
    wakeUp();
    setPulse((n) => n + 1);
  }, [audible, wakeUp]);

  // Onda en el nucleo cada vez que Atlas contesta de verdad.
  const lastMsg = chat.state?.messages.at(-1);
  const lastAtlasId = lastMsg?.from === 'atlas' ? lastMsg.id : null;
  useEffect(() => {
    if (lastAtlasId) setPulse((n) => n + 1);
  }, [lastAtlasId]);

  // Avisos de la oficina («necesita ayuda», «terminado»): Atlas los dice en voz alta si está libre.
  const desde = useRef(Date.now() - 10_000);
  const dichos = useRef(new Set<string>());
  const porDecir = useRef<string[]>([]);
  useEffect(() => {
    const nuevos = avisosParaDecir(data?.avisos ?? [], dichos.current, desde.current);
    for (const a of nuevos) porDecir.current.push(a.texto);
    if (nuevos.length) setFlash((n) => n + 1);
  }, [data?.avisos]);
  // Una tarea de la oficina terminada con nota: se abre en /cerebro?nota=… (el botón «Abrir» queda en el chat).
  const abiertas = useRef(new Set<string>());
  useEffect(() => {
    for (const nota of notasParaAbrir(data?.avisos ?? [], abiertas.current, desde.current)) abrirNota(nota);
  }, [data?.avisos]);
  const libre = voice.phase === 'idle' && !chat.busy;
  // Va después del anterior: en el mismo pintado ya tiene los avisos nuevos en la cola.
  useEffect(() => {
    if (!libre || porDecir.current.length === 0) return;
    const texto = porDecir.current.splice(0).join(' ');
    setPulse((n) => n + 1);
    if (!muted) void speak(texto);
  }, [libre, muted, speak, data?.avisos]);

  const shown: Status = coreStatus(voice.phase, engineCoreStatus(chat.state?.status));
  const messages: ChatMsg[] = chat.state ? chat.state.messages : initialChat;
  // Fallo activo en la oficina o en una terminal: el cerebro se queda en rojo hasta que se resuelva solo.
  const fallos = data?.fallos ?? [];
  const alarm = fallos.length > 0;
  const idleText = alarm ? (fallos.length > 1 ? `${fallos.length} fallos activos` : fallos[0]!.texto) : !awake ? 'En espera' : wake === 'on' ? 'Di «Atlas»' : STATUS_TEXT.idle;
  const statusText = voice.error ?? (shown === 'idle' ? idleText : STATUS_TEXT[shown]);
  const core = {
    state: STATUS_TEXT[shown],
    engine: textoMotor(chat.state),
    voice: voiceRow(voice.phase, voice.status),
    fpsSink,
  };

  // Foco de luz que sigue al cursor dentro del panel que está debajo.
  const onPointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
    const panel = (e.target as Element | null)?.closest?.('.at-panel') as HTMLElement | null;
    if (!panel) return;
    const r = panel.getBoundingClientRect();
    panel.style.setProperty('--px', `${e.clientX - r.left}px`);
    panel.style.setProperty('--py', `${e.clientY - r.top}px`);
  }, []);

  return (
    <main
      ref={mainRef}
      className="atlas"
      aria-label="Atlas"
      data-theme={theme}
      data-state={shown}
      data-awake={awake ? 'on' : 'off'}
      data-alarm={alarm ? 'on' : undefined}
      data-glass={glass.open ? 'open' : undefined}
      data-vista={pase.vista}
      onPointerMove={onPointerMove}
    >
      <div className="at-page" inert={pase.vista === 'business'}>
      <div className="at-bg at-glow" />
      <div className="at-bg at-dots" />
      <div className="at-bg at-vig" />

      <TopBar name={data?.userName ?? 'Dani'} online={!!data} notes={brain?.notes ?? null} links={brain?.links ?? null} sinNotas={cerebro === 'error'} />

      <div className="at-core">
        <div className="at-halo" />
        <HudRing
          notes={{ label: 'NOTAS', value: brain ? fmtNum(brain.notes) : '—' }}
          links={{ label: 'ENLACES', value: brain ? fmtNum(brain.links) : '—' }}
          nodes={{ label: 'NODOS', value: stats ? fmtNum(stats.nodes) : '—' }}
          conns={{ label: 'CONEXIONES', value: stats ? fmtNum(stats.links) : '—' }}
        />
        <BrainCore pulseToken={pulse} theme={theme} status={shown} level={levelRef} onFps={onFps} onStats={setStats} flashToken={flash} alarm={alarm} awake={awake} paused={glass.open || pase.vista !== 'atlas'} />
      </div>
      <button
        type="button"
        className="at-core-hit"
        aria-label={awake ? 'Activar el núcleo' : 'Encender el núcleo'}
        onClick={() => {
          wakeUp();
          setPulse((n) => n + 1);
        }}
      />

      <div className={`at-status${voice.error ? ' err' : ''}`}>
        <b>
          <i aria-hidden="true" />
          <span role="status">{statusText}</span>
        </b>
        <span>Ctrl + Espacio para hablar · di «Atlas»</span>
      </div>

      <LeftColumn
        data={data}
        sistema={data ? (sistema && sistema !== 'error' ? sistema : null) : mockSistema}
        core={core}
        onToggleTask={data ? onToggleTask : undefined}
        onTerminals={abrirTerminales}
        onOffice={() => abrirOficina()}
        onAviso={(a) => {
          void avisoVisto(a.id);
          if (a.terminal) abrirTerminales();
          else abrirOficina(a.piso);
        }}
        onQuit={() => void (window as unknown as { atlasShell?: { hide: () => Promise<void> } }).atlasShell?.hide()}
        settings={<AppFan voice={{ settings: voiceSettings.settings, set: voiceSettings.set, status: voice.status, wake }} theme={theme} onTheme={chooseTheme} />}
      />
      <RightColumn
        levelRef={levelRef}
        messages={messages}
        data={data}
        status={shown}
        onOpenDash={openGlass}
        chat={chat.connected ? { pending: chat.state?.pending ?? [], busy: chat.busy, error: chat.error, onAnswer: chat.answer, onStop: chat.stop, onReset: chat.reset, modelo: chat.state?.modelo?.id, cuota: chat.state?.cuota } : { pending: [], busy: false, error: chat.error }}
      />
      <Island
        listening={voice.phase === 'listening'}
        speaking={voice.phase === 'speaking'}
        muted={muted}
        onMic={() => {
          wakeUp();
          toggleMic();
        }}
        onMute={() => voiceSettings.set({ muted: !muted })}
        onSubmit={onSubmit}
      />
      {showFps && (
        <div className="at-fps">
          <FpsText sink={fpsSink} unit="fps" />
        </div>
      )}

      <div className="at-bg at-scan" />
      <div className="at-bg at-sweep" />
      </div>
      <div
        className="bos-asa"
        role="button"
        tabIndex={0}
        aria-label="Ir a businessOS (Ctrl + flecha derecha)"
        onPointerDown={pase.arrastreEntrar}
        onPointerEnter={() => void cargarBusiness()}
        onFocus={() => void cargarBusiness()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pase.entrar();
          }
        }}
      >
        <span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9.5 5.5L16 12l-6.5 6.5" />
          </svg>
          businessOS
        </span>
      </div>
      {bosMontado && (
        <Suspense fallback={null}>
          <BusinessOS theme={theme} vista={pase.vista} entrada={pase.entrada} onSalir={pase.salir} onArrastreSalir={pase.arrastreSalir} />
        </Suspense>
      )}
      <div className="bos-haz" ref={hazRef} aria-hidden="true" />
      <DashGlass
        open={glass.open}
        from={glass.from}
        theme={theme}
        onClose={closeGlass}
        onPopOut={() => {
          closeGlass();
          openPersonalOS();
        }}
      />
    </main>
  );
}

export function AtlasPage() {
  return (
    <PrivacyProvider>
      <AtlasScreen />
    </PrivacyProvider>
  );
}
