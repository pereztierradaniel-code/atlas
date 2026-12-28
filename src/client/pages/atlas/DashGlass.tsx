import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { esMensajeEmbed, origenDelMarco, type EmbedMsg } from '../../lib/embed';
import type { AtlasTheme } from './theme';

export interface DashGlassProps {
  /** Rectángulo del panel del dashboard en el momento de abrir: la capa crece desde ahí y vuelve ahí al cerrar. */
  from: DOMRect | null;
  open: boolean;
  theme: AtlasTheme;
  onClose: () => void;
  /** Botón «Abrir aparte» (ventana propia en Electron, pestaña en el navegador). Sin él, no sale. */
  onPopOut?: () => void;
  /** Página que se carga en el cristal. Si es del mismo origen, los cambios de tema le llegan por mensaje. */
  url?: string;
  /** Sección a la que ir dentro de la página, sin recargarla. Cada `n` nuevo es una petición. */
  ir?: { hash: string; n: number } | null;
  titulo?: string;
  subtitulo?: string;
  /** Contenido propio en lugar de la página (`url` se ignora). */
  children?: ReactNode;
}

const OPEN_MS = 560;
const CLOSE_MS = 380;
const EASE_OPEN = 'cubic-bezier(0.16, 0.9, 0.22, 1)';
const EASE_CLOSE = 'cubic-bezier(0.5, 0, 0.75, 0)';

/** Transformación que lleva el rectángulo final `to` encima de `from` (técnica FLIP). */
function flip(from: DOMRect, to: DOMRect): string {
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`;
}

/**
 * Lámina de cristal sobre Atlas con una página (por defecto, Personal OS entero menos God eye) o con contenido propio. El iframe lleva `?embed=atlas`, que
 * le pone la piel de cristal; Atlas detrás queda desenfocado y oscurecido, así que solo se intuye su color.
 * Se monta la primera vez que se abre y se conserva oculto: al volver a abrir no recarga.
 */
export function DashGlass({ from, open, theme, onClose, onPopOut, url, ir, titulo = 'Personal OS', subtitulo = 'dentro de Atlas', children }: DashGlassProps) {
  const sheetRef = useRef<HTMLElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);
  const [loaded, setLoaded] = useState(false);
  const fromRef = useRef(from);
  fromRef.current = from;
  const calm = typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  // El tema con el que se cargó el iframe (después, los cambios van por mensaje sin recargar).
  const [src] = useState(() => url ?? `/?embed=atlas&tema=${theme}`);
  const irPrevio = useRef(ir);
  useEffect(() => {
    if (!ir || ir === irPrevio.current) return;
    irPrevio.current = ir;
    // Otra petición de la misma sección: se vuelve a ella aunque dentro se haya navegado. Solo cambia la almohadilla, no recarga.
    if (frameRef.current) frameRef.current.src = src + ir.hash;
  }, [ir, src]);
  // Origen de la página incrustada (Personal OS = el de Atlas; el Dashboard de negocios, su puerto 4320): solo a él se habla y solo de él se escucha.
  const [origen] = useState(() => origenDelMarco(src, window.location.href));

  useEffect(() => {
    if (open) {
      setMounted(true);
      setVisible(true);
    }
  }, [open]);

  // Abrir: crece desde el panel. Cerrar: encoge hacia el panel y se oculta.
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el || !mounted) return;
    const src = fromRef.current;
    const to = el.getBoundingClientRect();
    const start = src && !calm ? flip(src, to) : 'scale(0.96)';
    if (open) {
      el.animate(
        [
          { transform: start, opacity: 0.35, borderRadius: '18px' },
          { transform: 'none', opacity: 1 },
        ],
        { duration: calm ? 160 : OPEN_MS, easing: EASE_OPEN },
      );
      el.focus({ preventScroll: true });
    } else if (visible) {
      const a = el.animate(
        [
          { transform: 'none', opacity: 1 },
          { transform: start, opacity: 0 },
        ],
        { duration: calm ? 120 : CLOSE_MS, easing: EASE_CLOSE, fill: 'forwards' },
      );
      a.onfinish = () => {
        setVisible(false);
        a.cancel();
      };
    }
    // `visible` no entra: solo reacciona a abrir/cerrar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mounted]);

  // Tema nuevo en Atlas: se lo dice al Personal OS incrustado (mismo origen) sin recargarlo.
  useEffect(() => {
    const w = frameRef.current?.contentWindow;
    if (w && loaded && origen) w.postMessage({ tipo: 'atlas-tema', tema: theme } satisfies EmbedMsg, origen);
  }, [theme, loaded, origen]);

  // Escape dentro del Personal OS llega como mensaje; fuera, con el teclado de Atlas.
  useEffect(() => {
    if (!open) return;
    const onMsg = (e: MessageEvent) => {
      if (origen && e.origin === origen && e.source === frameRef.current?.contentWindow && esMensajeEmbed(e.data) && e.data.tipo === 'pos-cerrar') onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('message', onMsg);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('message', onMsg);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);

  const onLoad = useCallback(() => setLoaded(true), []);

  if (!mounted) return null;
  return (
    <div className={`at-glass-layer${open ? ' open' : ''}`} hidden={!visible} aria-hidden={!open}>
      <div className="at-glass-scrim" onClick={onClose} />
      <section ref={sheetRef} className="at-glass" role="dialog" aria-modal="true" aria-label={titulo} tabIndex={-1}>
        <span className="at-glass-grain" aria-hidden="true" />
        <span className="at-glass-sheen" aria-hidden="true" />
        <header className="at-glass-bar">
          <span className="at-glass-title">
            <i aria-hidden="true" />
            {titulo}
            {subtitulo && <em>{subtitulo}</em>}
          </span>
          <span className="at-glass-actions">
            {onPopOut && (
              <button type="button" onClick={onPopOut} title="Abrir en su propia ventana">
                <ExternalLink aria-hidden="true" />
                <span>Abrir aparte</span>
              </button>
            )}
            <button type="button" className="close" onClick={onClose} aria-label={`Cerrar ${titulo}`} title="Cerrar (Esc)">
              <X aria-hidden="true" />
            </button>
          </span>
        </header>
        {children !== undefined ? (
          <div className="at-glass-body ready">{children}</div>
        ) : (
          <div className={`at-glass-body${loaded ? ' ready' : ''}`}>
            {!loaded && (
              <div className="at-glass-loading" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
            )}
            <iframe ref={frameRef} title={titulo} src={src + (ir?.hash ?? '')} onLoad={onLoad} />
          </div>
        )}
      </section>
    </div>
  );
}
