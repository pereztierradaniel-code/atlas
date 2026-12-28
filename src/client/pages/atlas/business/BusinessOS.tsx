// businessOS · segunda sección de Atlas (boceto C · Consola): núcleo 3D con las oficinas reales y zoom,
// negocios y «Requiere tu atención» a la izquierda, consola de métricas y agentes a la derecha, barra
// inferior y ventana de cristal del Dashboard de negocios; Oficinas abre la app Oficina.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { DASHBOARD_NEGOCIOS_URL, type BusinessAviso, type BusinessOficina } from '@shared/business';
import { DashGlass } from '../DashGlass';
import { abrirNota, abrirOficina } from '../oficinaLink';
import type { AtlasTheme } from '../theme';
import { useClock } from '../useClock';
import { HudNucleo, Marco, RADIO_REPOSO, Telemetria } from './Adornos';
import { BusinessCore, type OficinaEscena, type Proyeccion } from './BusinessCore';
import { tonoEstado } from './escena';
import { Consola, Dock, PanelAtencion, PanelNegocios, type PestanaOficina, type Ventana } from './Paneles';
import { TODOS, canalDe, delNegocio, type CasillaId } from './logicaPaneles';
import type { VistaPase } from './usePaseBusiness';
import { marcarInformeLeido, useDashboardNegocios, useOficinasBusiness, useResumenBusiness } from './useBusinessData';
import './business.css';
import './paneles.css';
import './detalle.css';

const pad = (n: number) => String(n).padStart(2, '0');

/** Lo que cuenta la etiqueta de cada oficina para el negocio marcado: lo publicado o las investigaciones en curso. */
function cuentaOficina(o: BusinessOficina, negocio: string): { n: number | string; de: string } {
  if (!o.canales) {
    const n = delNegocio(o.investigaciones, negocio).length;
    return { n, de: n === 1 ? 'investigación' : 'investigaciones' };
  }
  const c = canalDe(o, negocio);
  const uno = c?.publicados === 1;
  return { n: c?.publicados ?? '—', de: c?.contenido === 'publicaciones' ? (uno ? 'publicación' : 'publicaciones') : uno ? 'vídeo' : 'vídeos' };
}

export interface BusinessOSProps {
  theme: AtlasTheme;
  vista: VistaPase;
  entrada: number;
  onSalir: () => void;
  onArrastreSalir: (e: RPointerEvent<HTMLElement>) => void;
}

function IconoOficina({ nombre }: { nombre: string }) {
  if (/investig/i.test(nombre))
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6" />
        <path d="M19.5 19.5l-4.6-4.6" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20V8l8-4 8 4v12" />
      <path d="M9 20v-5h6v5" />
    </svg>
  );
}

function Marca() {
  return (
    <svg className="at-logo" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M16 2l12 7v14l-12 7-12-7V9z" />
      <path d="M16 2v28M4 9l24 14M28 9L4 23" strokeWidth="0.8" opacity="0.55" />
      <circle cx="16" cy="16" r="3.2" fill="currentColor" />
    </svg>
  );
}

function Reloj({ onSalir }: { onSalir: () => void }) {
  const now = useClock();
  return (
    <div className="at-when bos-when">
      <div>
        <b>Centro de mando</b>
        <span>{now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      <time dateTime={now.toISOString()}>
        {pad(now.getHours())}:{pad(now.getMinutes())}
        <small>:{pad(now.getSeconds())}</small>
      </time>
      <button type="button" className="bos-back" onClick={onSalir} aria-label="Volver a Atlas (Ctrl + flecha izquierda)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14.5 5.5L8 12l6.5 6.5" />
        </svg>
        <span className="bos-tip" role="tooltip">
          Volver a Atlas · <kbd>Ctrl</kbd> + <kbd>←</kbd>
        </span>
      </button>
    </div>
  );
}

export function BusinessOS({ theme, vista, entrada, onSalir, onArrastreSalir }: BusinessOSProps) {
  const activo = vista !== 'atlas';
  const { datos, error } = useOficinasBusiness(activo);
  const { datos: resumen } = useResumenBusiness(activo);
  const [sel, setSel] = useState<string | null>(null);
  const [negocio, setNegocio] = useState(TODOS);
  const [casilla, setCasilla] = useState<CasillaId>('visualizaciones');
  const [pestana, setPestana] = useState<PestanaOficina>('curso');
  const [ventana, setVentana] = useState<{ tipo: Ventana; desde: DOMRect } | null>(null);
  // Las dos ventanas se montan la primera vez que se abren y se conservan (no recargan).
  const [usadas, setUsadas] = useState<Set<Ventana>>(() => new Set());
  const dash = useDashboardNegocios(activo && ventana?.tipo === 'dashboard');
  // Informes que Dani ya ha abierto: se quitan al momento, sin esperar a la siguiente consulta.
  const [leidos, setLeidos] = useState<Set<string>>(() => new Set());
  const avisos = useMemo(() => (datos?.avisos ?? []).filter((a) => !leidos.has(a.id)), [datos, leidos]);
  const oficinas: BusinessOficina[] = useMemo(() => datos?.oficinas ?? [], [datos]);
  const escena: OficinaEscena[] = useMemo(() => oficinas.map((o) => ({ id: o.id, agentes: o.agentes.map((a) => ({ id: a.id, estado: a.estado })) })), [oficinas]);

  // Al salir de businessOS se vuelve a la vista general. `llegada` se enciende al terminar el paso
  // (dispara la coreografía) y no se apaga hasta volver del todo a Atlas, para que nada desaparezca al salir.
  const [llegada, setLlegada] = useState(false);
  useEffect(() => {
    if (vista === 'atlas') {
      setSel(null);
      setLlegada(false);
      setVentana(null);
    } else if (vista === 'business') setLlegada(true);
  }, [vista]);
  // Si la oficina o el negocio elegidos desaparecen, se sueltan.
  useEffect(() => {
    if (sel && !oficinas.some((o) => o.id === sel)) setSel(null);
  }, [oficinas, sel]);
  useEffect(() => {
    if (resumen && negocio !== TODOS && !resumen.negocios.some((n) => n.id === negocio)) setNegocio(TODOS);
  }, [resumen, negocio]);

  const abrir = useCallback(
    (tipo: Ventana, desde: DOMRect) => {
      // Oficinas abre directamente la app Oficina (en el piso elegido, si hay uno), sin ventana de cristal.
      if (tipo === 'oficinas') {
        abrirOficina(oficinas.find((o) => o.id === sel)?.numero);
        return;
      }
      setUsadas((u) => (u.has(tipo) ? u : new Set(u).add(tipo)));
      setVentana({ tipo, desde });
    },
    [oficinas, sel],
  );
  const cerrar = useCallback(() => setVentana(null), []);
  // Sección del Dashboard que pide un aviso (`n` cambia en cada clic, aunque la sección sea la misma).
  const [ir, setIr] = useState<{ hash: string; n: number } | null>(null);

  const onAviso = useCallback(
    (a: BusinessAviso, desde: DOMRect) => {
      if (a.tipo === 'aprobacion' && a.abre) {
        // Los vídeos se aprueban en el Dashboard: se abre su ventana en esa sección.
        setIr((x) => ({ hash: `#/videos/${a.abre}`, n: (x?.n ?? 0) + 1 }));
        abrir('dashboard', desde);
        return;
      }
      if (a.tipo === 'aprobacion') {
        abrirOficina(oficinas.find((o) => o.id === a.piso)?.numero);
        return;
      }
      if (a.nota) abrirNota(a.nota);
      else if (a.web ?? a.documento) window.open((a.web ?? a.documento)!, '_blank', 'noopener');
      setLeidos((l) => new Set(l).add(a.id));
      void marcarInformeLeido(a.piso, a.informeId);
    },
    [oficinas, abrir],
  );

  // Paralaje: los paneles se desplazan un poco con el ratón (variables en el DOM, sin pasar por React).
  const raiz = useRef<HTMLElement>(null);
  const onMover = useCallback((e: RPointerEvent<HTMLElement>) => {
    const el = raiz.current;
    if (!el || e.pointerType !== 'mouse') return;
    el.style.setProperty('--mx', ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
    el.style.setProperty('--my', ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3));
  }, []);

  const oficinaSel = oficinas.find((o) => o.id === sel) ?? null;
  const totalAgentes = oficinas.reduce((s, o) => s + o.agentes.length, 0);

  useEffect(() => {
    if (vista !== 'business') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sel && !ventana) {
        e.preventDefault();
        setSel(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vista, sel, ventana]);

  // Etiquetas HTML que siguen a cada oficina y pista bajo el núcleo: se mueven sin pasar por React.
  const etiquetas = useRef(new Map<string, HTMLButtonElement>());
  const pista = useRef<HTMLDivElement>(null);
  const hud = useRef<HTMLDivElement>(null);
  const consolaRef = useRef<HTMLElement | null>(null);
  const onFrame = useCallback((p: Proyeccion) => {
    // Si la etiqueta se metería bajo la consola derecha, va al otro lado de la plataforma.
    const consola = (consolaRef.current ??= raiz.current?.querySelector<HTMLElement>('.bos-consola') ?? null);
    const limite = (consola ? consola.getBoundingClientRect().left : window.innerWidth) - 16;
    for (const [id, o] of p.oficinas) {
      const el = etiquetas.current.get(id);
      if (!el) continue;
      const izq = o.x + o.r * 0.95 + el.offsetWidth > limite;
      const x = izq ? o.x - o.r * 0.95 - el.offsetWidth : o.x + o.r * 0.95;
      if ((el.dataset.lado === 'izq') !== izq) el.dataset.lado = izq ? 'izq' : '';
      el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(o.y - el.offsetHeight / 2)}px, 0)`;
    }
    const g = hud.current;
    if (g) g.style.transform = `translate3d(${p.nucleo.x.toFixed(1)}px, ${p.nucleo.y.toFixed(1)}px, 0) scale(${(p.nucleo.r / (window.innerHeight * RADIO_REPOSO)).toFixed(4)})`;
    const h = pista.current;
    if (h) h.style.transform = `translate3d(${Math.round(p.nucleo.x)}px, ${Math.round(p.nucleo.y + p.nucleo.r + 18)}px, 0) translateX(-50%)`;
  }, []);

  const [fps, setFps] = useState<number | null>(null);
  const verFps = typeof window !== 'undefined' && window.location.search.includes('fps');

  return (
    <section
      ref={raiz}
      className="bos"
      aria-label="businessOS"
      data-vista={vista}
      data-sel={sel ? 'on' : undefined}
      data-llegada={llegada ? '' : undefined}
      data-ventana={ventana ? '' : undefined}
      inert={vista === 'atlas'}
      onPointerMove={onMover}
    >
      <div className="bos-stage">
        <BusinessCore theme={theme} activo={activo && !ventana} oficinas={escena} seleccion={sel} onSeleccion={setSel} entrada={entrada} onFrame={onFrame} onFps={verFps ? setFps : undefined} />
      </div>
      <div className="at-bg bos-vig" />
      <div className="bos-aura" aria-hidden="true" />
      <div className="bos-malla" aria-hidden="true" />
      <Marco />
      <HudNucleo caja={hud} oficinas={oficinas} />
      <div className="at-bg at-scan" />

      <div className="bos-oficinas">
        {oficinas.map((o) => {
          const trabajando = o.agentes.filter((a) => a.estado === 'trabajando').length;
          const atencion = o.agentes.filter((a) => a.estado === 'esperando' || a.estado === 'ayuda' || a.estado === 'error').length;
          const cuenta = cuentaOficina(o, negocio);
          return (
            <button
              key={o.id}
              type="button"
              className="bos-of"
              aria-pressed={sel === o.id}
              data-dim={sel && sel !== o.id ? '' : undefined}
              ref={(el) => {
                if (el) etiquetas.current.set(o.id, el);
                else etiquetas.current.delete(o.id);
              }}
              onClick={() => setSel((s) => (s === o.id ? null : o.id))}
            >
              <i className="bos-of-ln" aria-hidden="true" />
              <span className="bos-of-ic">
                <IconoOficina nombre={o.nombre} />
              </span>
              <span className="bos-of-tx">
                <b>{o.nombre}</b>
                <span>
                  {o.agentes.length} agentes · <em data-on={trabajando > 0 ? '' : undefined}>{trabajando} trabajando</em>
                  {atencion > 0 && <i> · {atencion} esperan</i>}
                </span>
                <span className="bos-of-seg" aria-hidden="true">
                  {o.agentes.map((a) => (
                    <i key={a.id} data-tono={tonoEstado(a.estado)} />
                  ))}
                </span>
              </span>
              <span className="bos-of-n">
                <b>{cuenta.n}</b>
                <span>{cuenta.de}</span>
              </span>
              {o.demo && <span className="bos-of-demo">Demostración</span>}
            </button>
          );
        })}
      </div>
      <div className="bos-pista" ref={pista} aria-hidden={!sel}>
        <i aria-hidden="true" />
        Pulsa el núcleo o <kbd>Esc</kbd> para volver
      </div>

      <header className="at-top bos-top">
        <div className="at-brand bos-brand">
          <Marca />
          <b>
            business<span>OS</span>
          </b>
          <span className="bos-kick">Atlas · 02</span>
        </div>
        <Telemetria oficinas={oficinas} avisos={avisos} cargado={!!datos} />
        <Reloj onSalir={onSalir} />
      </header>

      <div className="bos-col">
        <PanelNegocios resumen={resumen} negocio={negocio} onNegocio={setNegocio} reinicio={entrada} />
        <PanelAtencion avisos={avisos} oficinas={oficinas} negocio={negocio} onAviso={onAviso} />
      </div>
      <Consola
        resumen={resumen}
        oficinas={oficinas}
        negocio={negocio}
        oficina={oficinaSel}
        casilla={casilla}
        onCasilla={setCasilla}
        pestana={pestana}
        onPestana={setPestana}
        reinicio={entrada}
      />
      <Dock onAbrir={abrir} agentes={totalAgentes} />

      {error && !datos && (
        <p className="bos-aviso" role="status">
          {error}
        </p>
      )}
      {verFps && fps !== null && <div className="at-fps bos-fps">{fps} fps</div>}

      <div className="bos-asa-salir" onPointerDown={onArrastreSalir} aria-hidden="true" />

      {usadas.has('dashboard') && (
        <DashGlass
          open={ventana?.tipo === 'dashboard'}
          from={ventana?.tipo === 'dashboard' ? ventana.desde : null}
          theme={theme}
          onClose={cerrar}
          titulo="Dashboard de negocios"
          subtitulo="en detalle"
          url={`${DASHBOARD_NEGOCIOS_URL}/?embed=atlas&tema=${theme}`}
          ir={ir}
          onPopOut={() => window.open(DASHBOARD_NEGOCIOS_URL, '_blank', 'noopener')}
        >
          {dash.datos?.encendido ? undefined : !dash.datos && !dash.error ? (
            // Aún no se sabe si está encendido: sin cargar la página (si no, se vería el error del navegador).
            <div className="at-glass-loading" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
          ) : (
            <div className="bos-apagado">
              <b>El Dashboard de negocios está apagado</b>
              <span>
                Arráncalo con <kbd>Iniciar.cmd</kbd> en <code>{'Documents\\Codigo\\Dashboard-negocios'}</code>. Esta ventana lo abrirá sola en cuanto responda.
              </span>
            </div>
          )}
        </DashGlass>
      )}
    </section>
  );
}
