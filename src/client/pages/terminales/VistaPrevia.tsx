// Vista previa (opción B + D): la web que se está creando, en escritorio, tablet y móvil a la vez.
// En el panel tiene «Sacar a ventana»; en la ventana flotante, elegir pantalla, «Siempre encima» y volver.

import { ExternalLink, Monitor, Pin, PinOff, RotateCw, Smartphone, Tablet, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CLAVE_DISPOSITIVOS,
  DISPOSITIVOS,
  ORDEN_DISPOSITIVOS,
  enEscritorio,
  escalaDispositivos,
  leerDispositivos,
  sacarAVentana,
  shellVista,
  type DispositivoId,
  type PantallaInfo,
  webPermitida,
} from './vistaPreviaLogica';

const ICONOS = { escritorio: Monitor, tablet: Tablet, movil: Smartphone } as const;

interface Props {
  url: string | null;
  /** Webs detectadas en las terminales (las de la seleccionada primero). */
  urls: readonly string[];
  onUrl: (url: string) => void;
  /** true = es la ventana flotante (no el panel). */
  ventana?: boolean;
}

function leerLocal(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

export function VistaPrevia({ url: pedida, urls, onUrl, ventana = false }: Props) {
  // Lo guardado o lo que llegue se vuelve a comprobar antes de incrustarlo.
  const url = webPermitida(pedida) ? pedida : null;
  const [dispositivos, setDispositivos] = useState<DispositivoId[]>(() => leerDispositivos(leerLocal(CLAVE_DISPOSITIVOS)));
  const [recarga, setRecarga] = useState(0);
  const [texto, setTexto] = useState(url ?? '');
  const [error, setError] = useState<string | null>(null);
  const [hueco, setHueco] = useState({ ancho: 0, alto: 0 });
  const lienzo = useRef<HTMLDivElement>(null);

  useEffect(() => setTexto(url ?? ''), [url]);

  useEffect(() => {
    const el = lienzo.current;
    if (!el) return;
    const medir = () => setHueco((h) => (h.ancho === el.clientWidth && h.alto === el.clientHeight ? h : { ancho: el.clientWidth, alto: el.clientHeight }));
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const alternar = (id: DispositivoId) => {
    setDispositivos((d) => {
      const nuevo = d.includes(id) ? d.filter((x) => x !== id) : ORDEN_DISPOSITIVOS.filter((x) => x === id || d.includes(x));
      const final = nuevo.length ? nuevo : d; // siempre queda al menos uno
      try {
        localStorage.setItem(CLAVE_DISPOSITIVOS, JSON.stringify(final));
      } catch {
        /* sin almacenamiento: solo dura esta sesión */
      }
      return final;
    });
  };

  const ir = (e: FormEvent) => {
    e.preventDefault();
    const limpia = texto.trim();
    const conEsquema = /^https?:\/\//i.test(limpia) ? limpia : `http://${limpia}`;
    if (!webPermitida(conEsquema)) {
      setError('Solo webs de este PC (no la propia app), por ejemplo localhost:5173');
      return;
    }
    setError(null);
    onUrl(new URL(conEsquema).href);
  };

  // El lienzo tiene 1rem de relleno por lado y cada marco lleva su rótulo debajo (~1.5rem).
  const escala = escalaDispositivos(dispositivos, hueco.ancho - 32, hueco.alto - 32 - 24);

  return (
    <div className={`tm-vista${ventana ? ' is-ventana' : ''}`}>
      <div className="tm-vista-barra" role="toolbar" aria-label="Vista previa">
        <form className="tm-vista-url" onSubmit={ir}>
          <label className="sr-only" htmlFor="tm-vista-url">Dirección de la web</label>
          <input
            id="tm-vista-url"
            list="tm-vista-urls"
            value={texto}
            placeholder="localhost:5173"
            spellCheck={false}
            aria-invalid={!!error}
            aria-describedby={error ? 'tm-vista-error' : undefined}
            onChange={(e) => {
              setTexto(e.target.value);
              setError(null);
            }}
          />
          <datalist id="tm-vista-urls">{urls.map((u) => <option key={u} value={u} />)}</datalist>
        </form>
        <button type="button" className="tm-icon" aria-label="Recargar" title="Recargar" disabled={!url} onClick={() => setRecarga((n) => n + 1)}><RotateCw size={15} /></button>
        <div className="tm-vista-disp" role="group" aria-label="Dispositivos">
          {ORDEN_DISPOSITIVOS.map((id) => {
            const Icono = ICONOS[id];
            return (
              <button key={id} type="button" className="tm-icon" aria-pressed={dispositivos.includes(id)} aria-label={DISPOSITIVOS[id].nombre} title={DISPOSITIVOS[id].nombre} onClick={() => alternar(id)}>
                <Icono size={15} />
              </button>
            );
          })}
        </div>
        {ventana ? <ControlesVentana /> : (
          <button type="button" className="tm-btn-ghost" disabled={!url} onClick={() => url && sacarAVentana(url)}><ExternalLink size={15} aria-hidden /> Sacar a ventana</button>
        )}
      </div>
      {error && <p id="tm-vista-error" className="tm-vista-error" role="alert">{error}</p>}

      <div ref={lienzo} className="tm-vista-lienzo">
        {!url ? (
          <div className="tm-empty">
            <h2>Sin web que mostrar</h2>
            <p>Arranca el servidor de desarrollo en una terminal (por ejemplo, npm run dev) y aparecerá aquí. También puedes escribir la dirección arriba.</p>
          </div>
        ) : (
          dispositivos.map((id) => {
            const d = DISPOSITIVOS[id];
            return (
              <figure key={id} className="tm-vista-marco">
                <div className="tm-vista-recorte" style={{ width: d.ancho * escala, height: d.alto * escala }}>
                  <iframe
                    key={`${url}-${recarga}`}
                    src={url}
                    title={`Vista previa en ${d.nombre.toLowerCase()}`}
                    sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
                    style={{ width: d.ancho, height: d.alto, transform: `scale(${escala})` }}
                  />
                </div>
                <figcaption>{d.nombre} · {d.ancho}×{d.alto}</figcaption>
              </figure>
            );
          })
        )}
      </div>
    </div>
  );
}

/** Solo en la ventana flotante de Electron: pantalla, siempre encima y volver al panel. */
function ControlesVentana() {
  const [pantallas, setPantallas] = useState<PantallaInfo[]>([]);
  const [encima, setEncima] = useState(false);
  const escritorio = enEscritorio();

  useEffect(() => {
    const s = shellVista();
    if (!escritorio || !s) return;
    void s.previewDisplays?.().then(setPantallas).catch(() => undefined);
    void s.previewState?.().then((e) => setEncima(e.onTop)).catch(() => undefined);
  }, [escritorio]);

  const cerrar = () => {
    const s = shellVista();
    if (s?.closePreview) void s.closePreview();
    else window.close();
  };

  return (
    <>
      {escritorio && pantallas.length > 1 && (
        <label className="tm-vista-pantalla">
          <span className="sr-only">Pantalla</span>
          <select
            value={pantallas.find((p) => p.actual)?.id ?? ''}
            onChange={(e) => {
              const id = Number(e.target.value);
              void shellVista()?.movePreview?.(id).then(() => setPantallas((ps) => ps.map((p) => ({ ...p, actual: p.id === id }))));
            }}
          >
            {pantallas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        </label>
      )}
      {escritorio && (
        <button
          type="button"
          className="tm-icon"
          aria-pressed={encima}
          aria-label="Siempre encima"
          title="Siempre encima"
          onClick={() => {
            const nuevo = !encima;
            void shellVista()?.previewOnTop?.(nuevo).then(() => setEncima(nuevo));
          }}
        >
          {encima ? <Pin size={15} /> : <PinOff size={15} />}
        </button>
      )}
      <button type="button" className="tm-btn-ghost" onClick={cerrar}><Undo2 size={15} aria-hidden /> Volver al panel</button>
    </>
  );
}
