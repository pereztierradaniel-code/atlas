// App de terminales (fase 7 de Atlas, paso 5: interfaz base). Arriba la barra con el proyecto, el modo
// (independiente / equipo), «Nueva terminal» y la vuelta a Atlas u oficina; a la izquierda proyectos,
// filtros y avisos; en el centro la rejilla de tarjetas; a la derecha hasta 4 terminales reales: apiladas si a
// cada una le toca un alto útil (se ve la caja de escritura) y, si no, en pestañas. Arriba, la barra de tokens.

import { AppWindow, ArrowLeft, Building2, Network, Plus, Settings, LayoutGrid, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TerminalMode, TerminalResumen } from '@shared/terminales';
import { BarraTokens } from '@client/components/BarraTokens';
import { BarraLateral } from './BarraLateral';
import { CanalSalidas } from './canalSalidas';
import { abrirEnPanel, ALTO_MIN_PANE_PX, ANCHO_MIN_PANE_PX, filtrarSesiones, MAX_PANEL, FILTROS_VACIOS, limpiarPanel, modoPanel, nombreProyecto, quitarDelPanel, type Filtros, type Panel } from './interfaz';
import { Progreso } from './Progreso';
import { NuevaTerminal } from './NuevaTerminal';
import { PanelTerminal } from './PanelTerminal';
import { RedVista } from './RedVista';
import { Tarjeta } from './Tarjeta';
import { guardarTema, leerTema, TEMAS, temaPorId, type TemaId } from './temas';
import { irALaOficina, volverAAtlasDesdeTerminales } from './terminalesLink';
import { esMovil } from '../../lib/movil';
import { useRedes } from './useRedes';
import { useTareas } from './useTareas';
import { useTerminales } from './useTerminales';
import { VistaPrevia } from './VistaPrevia';
import { CLAVE_URL, servidoresDe } from './vistaPreviaLogica';
import './terminales.css';

const CLAVE_MODO = 'tm-modo';
const CLAVE_RED = 'tm-red';
/** Comodidades de este navegador (qué modo y qué red se veían); si el almacenamiento falla, se ignora. */
function leerLocal(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}
function guardarLocal(clave: string, valor: string | null) {
  try {
    if (valor === null) localStorage.removeItem(clave);
    else localStorage.setItem(clave, valor);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

export function TerminalesPage() {
  const { meta, sesiones, conectado, error: errorCarga, recargar, equipo } = useTerminales();
  const tareas = useTareas();
  const [modo, setModoEstado] = useState<TerminalMode>(() => leerLocal(CLAVE_MODO) === 'equipo' ? 'equipo' : 'independiente');
  const [redId, setRedIdEstado] = useState<string | null>(() => leerLocal(CLAVE_RED));
  /** Vista previa en el centro (en lugar de tarjetas o red) y la web que enseña. */
  const [enVista, setEnVista] = useState(false);
  const [vistaUrl, setVistaUrlEstado] = useState<string | null>(() => leerLocal(CLAVE_URL));
  const setVistaUrl = (url: string) => {
    setVistaUrlEstado(url);
    guardarLocal(CLAVE_URL, url);
  };
  const verVistaPrevia = (url?: string) => {
    if (url) setVistaUrl(url);
    setEnVista(true);
  };
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_VACIOS);
  const [panel, setPanel] = useState<Panel>({ pila: [], seleccionada: null });
  const [temaId, setTemaId] = useState<TemaId>(leerTema);
  /** Diálogo «Nueva terminal»: null = cerrado. Desde un hueco de la red lleva qué hacer con la terminal creada. */
  const [nueva, setNueva] = useState<{ alCrear?: (s: TerminalResumen) => void } | null>(null);
  const [ajustes, setAjustes] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const reloj = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tema = temaPorId(temaId);
  /** Ids recién creados que aún no han llegado en la lista (para no sacarlos del panel antes de tiempo). */
  const pendientes = useRef(new Set<string>());

  const avisar = (msg: string) => {
    setAviso(msg);
    clearTimeout(reloj.current);
    reloj.current = setTimeout(() => setAviso(null), 6000);
  };
  useEffect(() => () => clearTimeout(reloj.current), []);
  const redes = useRedes(avisar);
  const setModo = (m: TerminalMode) => {
    setEnVista(false);
    setModoEstado(m);
    guardarLocal(CLAVE_MODO, m);
  };
  const setRedId = (id: string | null) => {
    setRedIdEstado(id);
    guardarLocal(CLAVE_RED, id);
  };

  // El menú de ajustes se cierra al pulsar fuera o con Escape.
  const ajustesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ajustes) return;
    const fuera = (e: MouseEvent) => {
      if (!ajustesRef.current?.contains(e.target as Node)) setAjustes(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAjustes(false);
        ajustesRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }
    };
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('mousedown', fuera);
      document.removeEventListener('keydown', tecla);
    };
  }, [ajustes]);

  // Un solo SSE para la salida de las terminales del panel (el navegador solo abre 6 conexiones por servidor).
  const avisarRef = useRef(avisar);
  avisarRef.current = avisar;
  const [canal] = useState(() => new CanalSalidas((m) => avisarRef.current(m)));
  useEffect(() => canal.poner(panel.pila), [canal, panel.pila]);
  useEffect(() => () => canal.cerrar(), [canal]);

  // Si una terminal desaparece de la lista (se quitó), sale también del panel.
  useEffect(() => {
    if (!meta) return;
    const ids = new Set(sesiones.map((s) => s.id));
    for (const id of ids) pendientes.current.delete(id);
    for (const id of pendientes.current) ids.add(id);
    setPanel((p) => limpiarPanel(p, ids));
  }, [sesiones, meta]);

  const visibles = useMemo(() => filtrarSesiones(sesiones, filtros), [sesiones, filtros]);
  const porId = useMemo(() => new Map(sesiones.map((s) => [s.id, s])), [sesiones]);
  const vivas = sesiones.filter((s) => s.viva).length;
  const abrir = (id: string) => setPanel((p) => abrirEnPanel(p, id));
  // Espacio del panel derecho: decide si las terminales van apiladas o en pestañas.
  const derecho = useRef<HTMLElement>(null);
  const [espacio, setEspacio] = useState<{ px: number; fila: boolean }>({ px: Infinity, fila: false });
  useEffect(() => {
    const el = derecho.current;
    if (!el) return;
    const medir = () => {
      const cs = getComputedStyle(el);
      const fila = cs.flexDirection === 'row';
      const px = fila
        ? el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
        : el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      setEspacio((a) => (a.px === px && a.fila === fila ? a : { px, fila }));
    };
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  const modoDerecho = modoPanel(panel.pila.length, espacio.px, espacio.fila ? ANCHO_MIN_PANE_PX : ALTO_MIN_PANE_PX);
  const enPestanas = modoDerecho === 'pestanas';
  const visible = panel.seleccionada && panel.pila.includes(panel.seleccionada) ? panel.seleccionada : panel.pila[0] ?? null;
  const urlsVista = useMemo(() => servidoresDe(sesiones, panel.seleccionada), [sesiones, panel.seleccionada]);

  const elegirTema = (id: TemaId) => {
    setTemaId(id);
    guardarTema(id);
  };

  return (
    <div className="tm-app" data-tema={temaId} data-modo={modo} data-vista={enVista ? '' : undefined} style={tema.vars as CSSProperties}>
      <header className="tm-top">
        <div className="tm-brand">
          <span className="tm-brand-mark" aria-hidden />
          <h1>Terminales</h1>
          <span className="tm-top-proj" title={filtros.proyecto ?? undefined}>{filtros.proyecto ? nombreProyecto(filtros.proyecto) : 'Todos los proyectos'}</span>
        </div>
        <div className="tm-seg" role="radiogroup" aria-label="Modo">
          <button type="button" role="radio" aria-checked={!enVista && modo === 'independiente'} onClick={() => setModo('independiente')}><LayoutGrid size={14} aria-hidden /> Independiente</button>
          <button type="button" role="radio" aria-checked={!enVista && modo === 'equipo'} onClick={() => setModo('equipo')}><Network size={14} aria-hidden /> Equipo</button>
          <button type="button" role="radio" aria-checked={enVista} onClick={() => verVistaPrevia(vistaUrl ?? urlsVista[0])}><AppWindow size={14} aria-hidden /> Vista previa</button>
        </div>
        <BarraTokens className="tm-tokens" />
        <div className="tm-top-right">
          <span className={`tm-conn${conectado ? ' is-on' : ''}`} title={conectado ? 'Conectado en vivo' : 'Sin conexión en vivo'}>
            {conectado ? <Wifi size={14} aria-hidden /> : <WifiOff size={14} aria-hidden />} {vivas}/{meta?.max ?? 12}
          </span>
          <button type="button" className="tm-btn" disabled={!meta || vivas >= (meta?.max ?? 12)} onClick={() => setNueva({})}><Plus size={15} aria-hidden /> Nueva terminal</button>
          <div className="tm-pop-wrap" ref={ajustesRef}>
            <button type="button" className="tm-icon" aria-label="Ajustes" aria-expanded={ajustes} onClick={() => setAjustes((v) => !v)}><Settings size={16} /></button>
            {ajustes && (
              <div className="tm-pop" role="group" aria-label="Tema de la app">
                <h2>Tema</h2>
                {TEMAS.map((t) => (
                  <button key={t.id} type="button" className="tm-theme" autoFocus={t.id === temaId} aria-pressed={t.id === temaId} onClick={() => elegirTema(t.id)}>
                    <span className="tm-swatch" aria-hidden>
                      {['--tm-bg', '--tm-tx', '--tm-ac', '--tm-ac2'].map((v) => <i key={v} style={{ background: t.vars[v] }} />)}
                    </span>
                    <span><strong>{t.nombre}</strong><small>{t.descripcion}</small></span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="tm-btn-ghost" onClick={irALaOficina}><Building2 size={15} aria-hidden /> Oficina</button>
          <button type="button" className="tm-btn-ghost" onClick={volverAAtlasDesdeTerminales}><ArrowLeft size={15} aria-hidden /> {esMovil(window) ? 'Inicio' : 'Atlas'}</button>
        </div>
      </header>

      <BarraLateral
        sesiones={sesiones}
        filtros={filtros}
        onFiltros={setFiltros}
        onAbrir={abrir}
        redes={redes.redes}
        redActiva={modo === 'equipo' ? (redes.redes.find((r) => r.id === redId) ?? redes.redes[0])?.id ?? null : null}
        onRed={(id) => {
          setRedId(id);
          setModo('equipo');
        }}
      />

      <main
        className={`tm-main${enVista ? ' is-vista' : modo === 'equipo' && meta ? ' is-red' : ''}`}
        aria-label={enVista ? 'Vista previa' : modo === 'independiente' ? 'Terminales' : 'Red del equipo'}
      >
        {enVista ? (
          <VistaPrevia url={vistaUrl} urls={urlsVista} onUrl={setVistaUrl} />
        ) : errorCarga && !meta ? (
          <div className="tm-empty" role="alert">
            <h2>No se pudo cargar</h2>
            <p>{errorCarga}</p>
            <button type="button" className="tm-btn" onClick={recargar}>Reintentar</button>
          </div>
        ) : !meta ? (
          <div className="tm-grid" aria-busy="true" aria-label="Cargando">
            {[0, 1, 2].map((i) => <div key={i} className="tm-card is-skeleton" />)}
          </div>
        ) : modo === 'equipo' ? (
          <RedVista
            uso={redes}
            redId={redId}
            onElegirRed={setRedId}
            sesiones={sesiones}
            porId={porId}
            panel={panel}
            tema={tema}
            puedeCrear={vivas < meta.max}
            onAbrir={abrir}
            onNuevaTerminal={(alCrear) => setNueva({ alCrear })}
            avisar={avisar}
            equipo={equipo}
            tareas={tareas.tareas}
          />
        ) : sesiones.length === 0 ? (
          <div className="tm-empty">
            <h2>Sin terminales</h2>
            <p>Abre una con Claude Code, Codex, OpenCode o PowerShell en la carpeta de un proyecto.</p>
            <button type="button" className="tm-btn" onClick={() => setNueva({})}><Plus size={15} aria-hidden /> Nueva terminal</button>
          </div>
        ) : visibles.length === 0 ? (
          <div className="tm-empty">
            <h2>Ninguna terminal con estos filtros</h2>
            <button type="button" className="tm-btn-ghost" onClick={() => setFiltros(FILTROS_VACIOS)}>Quitar filtros</button>
          </div>
        ) : (
          <div className="tm-grid">
            {visibles.map((s) => (
              <Tarjeta key={s.id} sesion={s} enPanel={panel.pila.includes(s.id)} seleccionada={panel.seleccionada === s.id} onAbrir={() => abrir(s.id)} />
            ))}
          </div>
        )}
      </main>

      <section ref={derecho} className={`tm-right${panel.pila.length ? '' : ' is-empty'}${enPestanas ? ' is-tabs' : ''}`} aria-label="Terminales abiertas">
        {panel.pila.length === 0 ? (
          <p className="tm-right-empty">Pulsa una tarjeta o un nodo de la red para abrir aquí su terminal. Caben {MAX_PANEL} a la vez; la siguiente sustituye a la seleccionada.</p>
        ) : (
          <>
          {enPestanas && (
            <div className="tm-tabs" role="tablist" aria-label="Terminales abiertas">
              {panel.pila.map((id) => {
                const s = porId.get(id);
                if (!s) return null;
                const sel = id === visible;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    className={`tm-tab${sel ? ' is-sel' : ''}`}
                    aria-selected={sel}
                    aria-controls={`tm-pane-${id}`}
                    title={s.nombre}
                    onClick={() => setPanel((p) => (p.seleccionada === id ? p : { ...p, seleccionada: id }))}
                  >
                    <span className={`tm-dot is-${s.estado}`} aria-hidden />
                    <span className="tm-tab-name">{s.nombre}</span>
                    <Progreso sesion={s} compacto />
                  </button>
                );
              })}
            </div>
          )}
          {panel.pila.map((id) => {
            const s = porId.get(id);
            return s ? (
              <PanelTerminal
                key={id}
                sesion={s}
                canal={canal}
                tema={tema}
                seleccionada={panel.seleccionada === id}
                oculta={enPestanas && id !== visible}
                onSeleccionar={() => setPanel((p) => (p.seleccionada === id ? p : { ...p, seleccionada: id }))}
                onOcultar={() => setPanel((p) => quitarDelPanel(p, id))}
                onError={avisar}
                tareas={tareas.tareas}
                onTareas={tareas.recargar}
                onVistaPrevia={verVistaPrevia}
              />
            ) : null;
          })}
          </>
        )}
      </section>

      <div className="tm-toast-zone" aria-live="assertive">{aviso && <p className="tm-toast">{aviso}</p>}</div>

      {nueva && meta && (
        <NuevaTerminal
          meta={meta}
          carpetaInicial={filtros.proyecto}
          modo={nueva.alCrear ? 'equipo' : 'independiente'}
          tareas={tareas.tareas}
          onCerrar={() => setNueva(null)}
          onCreada={(s) => {
            pendientes.current.add(s.id);
            nueva.alCrear?.(s);
            setNueva(null);
            abrir(s.id);
          }}
        />
      )}
    </div>
  );
}
