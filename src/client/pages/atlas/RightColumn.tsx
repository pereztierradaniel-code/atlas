import { Maximize2, RotateCcw, Square } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MutableRefObject } from 'react';
import { initialChat, mockDash, type ChatMsg, type DashKey } from './mock';
import type { AtlasPermissionRequest, AtlasSaldo, AtlasSnapshot } from '@shared/atlas';
import { textoSaldo } from './format';
import { useSaldo } from './useDatos';
import { nombreModelo } from '@shared/modelos';
import { abrirAdjunto } from './oficinaLink';
import { usePrivacy } from './privacy';
import type { AtlasStatus } from './theme';

interface DashData {
  tareas: { done: number; total: number; next: string };
  proyectos: { name: string; pct: number }[];
  saldo: ReturnType<typeof textoSaldo> & { baja: boolean };
}

/** Saldo siempre real. Tareas y proyectos reales si hay datos; si no (página de pruebas), los de ejemplo. */
function dashData(data: AtlasSnapshot | null, real: AtlasSaldo | null | undefined | 'error'): DashData {
  const saldo = { ...textoSaldo(real), baja: !real || real === 'error' || real.semana <= 0 };
  if (!data) return { tareas: mockDash.tareas, proyectos: mockDash.proyectos, saldo };
  return {
    tareas: { ...data.stats, next: data.stats.next ? 'Siguiente: ' + data.stats.next : 'Nada más pendiente hoy' },
    proyectos: data.projects.slice(0, 5),
    saldo,
  };
}

const pct = (done: number, total: number) => (total > 0 ? (done / total) * 100 : 0);

const DASH_TABS: { key: DashKey; label: string }[] = [
  { key: 'saldo', label: 'Saldo' },
  { key: 'tareas', label: 'Tareas' },
  { key: 'proyectos', label: 'Proyectos' },
];

/** "Siguiente: 10:15 Mandar CV" con el titulo tapado si toca. */
function nextText(next: string, hide: (s: string) => string): string {
  const prefix = 'Siguiente: ';
  return next.startsWith(prefix) ? prefix + hide(next.slice(prefix.length)) : next;
}

/** Gráfica del saldo: línea luminosa con relleno degradado por debajo. */
function Spark({ trend, blur }: { trend: number[]; blur: boolean }) {
  const id = `at-spark-${useId().replace(/:/g, '')}`;
  const H = 26;
  const W = 150;
  // `trend` ya viene en coordenadas de la gráfica (0 arriba, 26 abajo), como antes.
  const y = (v: number) => Math.min(Math.max(v, 0), H);
  const pts = trend.map((v, i) => `${((i / Math.max(trend.length - 1, 1)) * W).toFixed(1)} ${y(v).toFixed(1)}`);
  const line = `M${pts.join('L')}`;
  return (
    <svg className={`at-spark${blur ? ' at-blur' : ''}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="fill-stop" stopOpacity="0.4" />
          <stop offset="1" className="fill-stop" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line}V${H}H0Z`} fill={`url(#${id})`} />
      <path d={line} className="line" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function DashView({ view, d }: { view: DashKey; d: DashData }) {
  const pr = usePrivacy();
  if (view === 'saldo') {
    const s = d.saldo;
    return (
      <>
        <div className="at-big">{pr.money(s.amount)}</div>
        <div className={s.baja ? 'at-sub' : 'at-ok'}>{pr.money(s.delta)}</div>
        {s.trend.length > 0 && <Spark trend={s.trend} blur={pr.hideMoney} />}
        <div className="at-more at-sub">{pr.money(s.spent)}</div>
      </>
    );
  }
  if (view === 'tareas') {
    const t = d.tareas;
    return (
      <>
        <div className="at-big">
          {t.done} / {t.total}
        </div>
        <div className="at-bar">
          <i style={{ width: `${pct(t.done, t.total)}%` }} />
        </div>
        <div className="at-sub">{nextText(t.next, pr.item)}</div>
      </>
    );
  }
  return (
    <>
      {d.proyectos.map((p, i) => (
        <div key={p.name} className={i > 2 ? 'at-more' : undefined}>
          <div className="at-prow">
            <span>{pr.name(p.name)}</span>
            <b>{Math.round(p.pct)}%</b>
          </div>
          <div className="at-bar">
            <i style={{ width: `${p.pct}%` }} />
          </div>
        </div>
      ))}
    </>
  );
}

/** Abre Personal OS a pantalla completa: en el cascaron de Electron, en su propia ventana; en el navegador, en otra pestaña. */
export function openPersonalOS(): void {
  const shell = (window as unknown as { atlasShell?: { openOS?: () => Promise<unknown> } }).atlasShell;
  if (shell?.openOS) void shell.openOS();
  else window.open('/', '_blank', 'noopener');
}

const BARS = 64;
const WAVE_LABEL: Record<AtlasStatus, string> = { idle: 'Silencio', listening: 'Micro · Dani', thinking: 'Procesando', speaking: 'Voz · Atlas' };

/**
 * Onda de voz en 64 barras simétricas. Solo se mueve con el volumen real de `levelRef` (tu voz o la de Atlas);
 * en silencio queda una línea quieta. Al pensar, un barrido suave recorre la línea (indica estado, no imita sonido).
 * Los colores se leen de las variables del tema.
 */
function Waveform({ levelRef, status }: { levelRef: MutableRefObject<number>; status: AtlasStatus }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const bars = new Float32Array(BARS);
    let raf = 0;
    let shown = 0;
    let ac = '46,155,255';
    let hi = '168,216,255';
    let readAt = -1e9;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - readAt > 500) {
        readAt = now;
        const cs = getComputedStyle(cv);
        ac = cs.getPropertyValue('--ac-rgb').trim() || ac;
        hi = cs.getPropertyValue('--hi-rgb').trim() || hi;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(cv.clientWidth * dpr);
      const h = Math.round(cv.clientHeight * dpr);
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      shown += (levelRef.current - shown) * 0.35;
      const t = now / 1000;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = `rgba(${ac},.25)`;
      ctx.fillRect(0, Math.floor(h / 2), w, 1);
      const bw = w / BARS;
      const sweep = statusRef.current === 'thinking' && !reduce ? ((t * 0.45) % 1.4) - 0.2 : -9;
      for (let i = 0; i < BARS; i++) {
        const u = (i + 0.5) / BARS;
        const env = Math.sin(Math.PI * u);
        const live = shown > 0.03 ? shown * env * (0.35 + 0.65 * Math.abs(Math.sin(i * 1.7 + t * 7) * Math.sin(i * 0.37 - t * 3.3))) : 0;
        const glow = Math.max(0, 1 - Math.abs(u - sweep) / 0.12) * 0.14;
        const target = Math.max(live, glow);
        bars[i] = (bars[i] ?? 0) + (target - (bars[i] ?? 0)) * 0.3;
        const v = bars[i] ?? 0;
        const bh = Math.max(dpr, v * h);
        ctx.fillStyle = `rgba(${v > 0.45 ? hi : ac},${(0.45 + 0.55 * v).toFixed(2)})`;
        ctx.fillRect(i * bw + bw * 0.25, (h - bh) / 2, bw * 0.5, bh);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [levelRef]);
  return <canvas ref={ref} className="at-wave-canvas" aria-label="Onda de voz de Atlas" />;
}

export interface RightColumnProps {
  data?: AtlasSnapshot | null;
  /** Volumen 0..1 del audio real (micro o voz de Atlas), en una ref para no re-renderizar. */
  levelRef: MutableRefObject<number>;
  messages: ChatMsg[];
  /** Motor de Claude: permisos pendientes y controles. Sin motor conectado no hay botones. */
  chat?: ChatControls;
  /** Estado del núcleo: rótulo de la onda de voz. */
  status?: AtlasStatus;
  /** Abre el Personal OS en la capa de cristal desde este rectángulo. Sin ella, se abre aparte como antes. */
  onOpenDash?: (from: DOMRect) => void;
}

export interface ChatControls {
  pending: AtlasPermissionRequest[];
  busy: boolean;
  error: string | null;
  onAnswer?: (id: string, allow: boolean) => void;
  onStop?: () => void;
  onReset?: () => void;
  /** Modelo que atiende ahora o el predeterminado; si aún no se sabe, el rótulo dice «Claude». */
  modelo?: string;
  cuota?: { agotada: boolean; reinicio: string | null };
}

/** Rótulo corto del modelo: «nvidia/nemotron-…:free» → «nemotron-…:free». */
export function rotuloModelo(chat?: ChatControls): string {
  if (chat?.cuota?.agotada) return 'Cuota agotada';
  const id = chat?.modelo;
  if (!id) return 'Claude';
  const corto = nombreModelo(id);
  return corto.length > 28 ? `${corto.slice(0, 27)}…` : corto;
}

/** Mensajes del chat con desplazamiento: siempre se ve lo ultimo. */
export function ChatPanel({ messages, chat, hide }: { messages: ChatMsg[]; chat?: ChatControls; hide: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const lastId = messages.at(-1)?.id;
  const pendingCount = chat?.pending.length ?? 0;
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId, pendingCount]);
  return (
    <section className="at-panel at-chat">
      <h2 className="at-label">
        <i>06</i>Chat<em title={chat?.modelo ?? undefined}>{rotuloModelo(chat)}</em>
        <span className="at-chat-tools">
          {chat?.busy && chat.onStop && (
            <button type="button" onClick={chat.onStop} aria-label="Detener a Atlas" title="Detener">
              <Square aria-hidden="true" />
            </button>
          )}
          {chat?.onReset && !chat.busy && messages.length > 0 && (
            <button type="button" onClick={chat.onReset} aria-label="Nueva conversación" title="Nueva conversación">
              <RotateCcw aria-hidden="true" />
            </button>
          )}
        </span>
      </h2>
      <div className="at-msgs" ref={box} aria-live="polite">
        {messages.slice(-30).map((m) => (
          <div key={m.id} className={`at-msg ${m.from === 'user' ? 'user' : m.from === 'tool' ? 'tool' : 'bot'}${hide ? ' at-secret' : ''}`}>
            {m.text}
            {m.adjunto && (
              <button type="button" className="at-msg-open" onClick={() => abrirAdjunto(m.adjunto!)} title={m.adjunto.titulo}>
                Abrir
              </button>
            )}
          </div>
        ))}
        {chat?.pending.map((p) => (
          <div key={p.id} className="at-perm" role="alertdialog" aria-label="Atlas pide permiso">
            <span className="at-perm-title">Pide permiso</span>
            <span className="at-perm-text">{p.summary}</span>
            <span className="at-perm-btns">
              <button type="button" className="ok" onClick={() => chat.onAnswer?.(p.id, true)}>
                Permitir
              </button>
              <button type="button" onClick={() => chat.onAnswer?.(p.id, false)}>
                Denegar
              </button>
            </span>
          </div>
        ))}
        {chat?.error && <div className="at-msg err">{chat.error}</div>}
      </div>
    </section>
  );
}

export function RightColumn({ levelRef, messages = initialChat, data = null, chat, status = 'idle', onOpenDash }: RightColumnProps) {
  const pr = usePrivacy();
  const dashRef = useRef<HTMLElement>(null);
  const openDash = () => {
    const r = dashRef.current?.getBoundingClientRect();
    if (onOpenDash && r) onOpenDash(r);
    else openPersonalOS();
  };
  const d = dashData(data, useSaldo());
  const [view, setView] = useState<DashKey>('saldo');
  return (
    <aside className="at-col at-right" aria-label="Panel de datos, voz y chat">
      <div className="at-dash-slot">
        <section ref={dashRef} className="at-panel at-dash" onClick={openDash} title="Abrir Personal OS">
          <div className="at-tabs" role="tablist" aria-label="Dashboard">
            {DASH_TABS.map((c) => (
              <button
                key={c.key}
                type="button"
                role="tab"
                aria-selected={view === c.key}
                className={view === c.key ? 'on' : ''}
                onClick={(e) => {
                  e.stopPropagation();
                  setView(c.key);
                }}
              >
                {c.label}
              </button>
            ))}
            <button
              type="button"
              className="at-expand"
              aria-label="Abrir Personal OS a pantalla completa"
              title="Abrir Personal OS"
              onClick={(e) => {
                e.stopPropagation();
                openDash();
              }}
            >
              <Maximize2 aria-hidden="true" />
            </button>
          </div>
          <DashView view={view} d={d} />
        </section>
      </div>

      <section className="at-panel at-wave">
        <h2 className="at-label">
          <i>05</i>Voz<em>{WAVE_LABEL[status]}</em>
        </h2>
        <Waveform levelRef={levelRef} status={status} />
      </section>

      <ChatPanel messages={messages} chat={chat} hide={pr.hideChat} />
    </aside>
  );
}
