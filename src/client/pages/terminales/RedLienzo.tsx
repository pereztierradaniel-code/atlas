// Lienzo de la red de terminales: las líneas se pintan en un <canvas> (redDibujo.ts) y encima van los nodos,
// que son elementos normales (se pueden enfocar y pulsar con el teclado). Aquí vive toda la interacción:
// arrastrar nodos, tirar una línea de un nodo a otro, elegir una línea y rellenar los huecos.

import { ArrowLeftRight, ChevronRight, Plus, Repeat2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as PE } from 'react';
import { MAX_CAPAS, MAX_NODOS_RED, alternarDoble, capasDe, compactarCapas, conectar, invertirLinea, quitarLinea, quitarNodo, type RedTerminales } from '@shared/redes';
import type { TerminalResumen } from '@shared/terminales';
import type { MensajeVisto } from '@shared/equipo';
import type { Panel } from './interfaz';
import { NodoRedVista } from './NodoRedVista';
import { ALTO_ROTULO, DESTELLO_MS, capaEnX, destellos, capasEnUso, centroCapa, colocar, curvaAPunto, curvaEntre, distanciaACurva, hebrasDe, puntoEnCurva, type Caja, type Lienzo } from './red';
import { pintarFijo, pintarPulsos, rgbDe, type LineaDibujo } from './redDibujo';
import type { Tema } from './temas';
import type { CambioRed } from './useRedes';

const HEBRAS = 6;
const UMBRAL_ARRASTRE = 4;
const RADIO_LINEA = 8;

interface Props {
  red: RedTerminales;
  porId: ReadonlyMap<string, TerminalResumen>;
  panel: Panel;
  tema: Tema;
  /** Terminales abiertas que no están en ninguna red. */
  libres: readonly TerminalResumen[];
  puedeCrear: boolean;
  onCambiar: (fn: (red: RedTerminales) => CambioRed | null) => void;
  onAbrir: (sesionId: string) => void;
  onNuevaEnNodo: (nodoId: string) => void;
  /** Mensajes recientes del equipo de esta red (paso 8): cada uno ilumina su línea unos segundos. */
  mensajes?: readonly MensajeVisto[];
}

interface Gesto {
  tipo: 'nodo' | 'cable';
  id: string;
  x0: number;
  y0: number;
  /** Del puntero al centro del nodo, para que no «salte» al empezar a arrastrar. */
  dx: number;
  dy: number;
  movido: boolean;
}

const claveLinea = (de: string, a: string) => `${de}>${a}`;

const SIN_MENSAJES: readonly MensajeVisto[] = [];

export function RedLienzo({ red, porId, panel, tema, libres, puedeCrear, onCambiar, onAbrir, onNuevaEnNodo, mensajes = SIN_MENSAJES }: Props) {
  const lienzoRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fijoRef = useRef<HTMLCanvasElement | null>(null);
  const gesto = useRef<Gesto | null>(null);
  const saltarClick = useRef(false);
  const [lienzo, setLienzo] = useState<Lienzo>({ ancho: 0, alto: 0 });
  const [arrastre, setArrastre] = useState<{ id: string; cx: number; cy: number } | null>(null);
  const [cable, setCable] = useState<{ de: string; x: number; y: number } | null>(null);
  /** Modo «conectar» con clic o teclado: nodo de origen a la espera de destino. */
  const [origen, setOrigen] = useState<string | null>(null);
  /** Línea elegida. `nodo` = se abrió desde el botón «líneas» de ese nodo y se pueden recorrer las suyas. */
  const [lineaSel, setLineaSel] = useState<{ de: string; a: string; nodo?: string } | null>(null);
  /** Elemento que abrió el menú flotante, para devolverle el foco al cerrarlo. */
  const abridor = useRef<HTMLElement | null>(null);
  const [lineaEncima, setLineaEncima] = useState<string | null>(null);
  const [menuHueco, setMenuHueco] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = lienzoRef.current;
    if (!el) return;
    const medir = () => setLienzo((l) => (l.ancho === el.clientWidth && l.alto === el.clientHeight ? l : { ancho: el.clientWidth, alto: el.clientHeight }));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Si la red cambia por fuera (otra red, nodo borrado), lo seleccionado que ya no exista se suelta.
  useEffect(() => {
    const ids = new Set(red.nodos.map((n) => n.id));
    setOrigen((o) => (o && !ids.has(o) ? null : o));
    setMenuHueco((m) => (m && !ids.has(m) ? null : m));
    setLineaSel((s) => (s && !red.lineas.some((l) => l.de === s.de && l.a === s.a) ? null : s));
    if (gesto.current && !ids.has(gesto.current.id)) {
      gesto.current = null;
      setArrastre(null);
      setCable(null);
    }
  }, [red.nodos, red.lineas]);

  const sesionDe = useCallback((sesionId: string | null) => (sesionId ? porId.get(sesionId) ?? null : null), [porId]);

  const cajas = useMemo(() => {
    if (!lienzo.ancho) return new Map<string, Caja>();
    const nodos = arrastre ? red.nodos.map((n) => (n.id === arrastre.id ? { ...n, x: arrastre.cx / lienzo.ancho, y: arrastre.cy / lienzo.alto } : n)) : red.nodos;
    return colocar(nodos, lienzo);
  }, [red.nodos, lienzo, arrastre]);

  // Las líneas se iluminan con los mensajes reales del equipo (paso 8). Un reloj apaga el brillo a los
  // DESTELLO_MS; solo corre mientras queda algún mensaje reciente.
  const [reloj, setReloj] = useState(() => Date.now());
  useEffect(() => setReloj(Date.now()), [mensajes]);
  const vivas = useMemo(() => destellos(mensajes, reloj, DESTELLO_MS), [mensajes, reloj]);
  useEffect(() => {
    if (vivas.size === 0) return;
    const t = setTimeout(() => setReloj(Date.now()), 400);
    return () => clearTimeout(t);
  }, [vivas, reloj]);
  const claveVivas = [...vivas].sort().join('|');

  const lineas = useMemo<LineaDibujo[]>(
    () =>
      red.lineas.flatMap((l) => {
        const a = cajas.get(l.de);
        const b = cajas.get(l.a);
        if (!a || !b) return [];
        const clave = claveLinea(l.de, l.a);
        const curva = curvaEntre(a, b);
        return [
          {
            clave,
            curva,
            hebras: hebrasDe(curva, clave, HEBRAS),
            doble: l.doble,
            marcada: lineaEncima === clave || (lineaSel?.de === l.de && lineaSel.a === l.a),
            fluye: vivas.has(claveLinea(l.de, l.a)),
            fluyeVuelta: l.doble && vivas.has(claveLinea(l.a, l.de)),
          },
        ];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `vivas` cambia de objeto con cada tic; basta su contenido
    [red.lineas, cajas, lineaEncima, lineaSel, claveVivas],
  );

  const colores = useMemo(() => ({ hebra: rgbDe(tema.vars['--tm-ac2']), nucleo: rgbDe(tema.vars['--tm-tx']), pulso: rgbDe(tema.vars['--tm-ac']) }), [tema]);

  // ---- Pintado: lo fijo a un lienzo aparte y, si hay flujo, un bucle que solo añade los pulsos ----
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !lienzo.ancho || !lienzo.alto) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(lienzo.ancho * dpr);
    const h = Math.round(lienzo.alto * dpr);
    const fijo = (fijoRef.current ??= document.createElement('canvas'));
    for (const c of [cv, fijo]) {
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
    }
    const fctx = fijo.getContext('2d');
    const ctx = cv.getContext('2d');
    if (!fctx || !ctx) return;
    const origenCable = cable ? cajas.get(cable.de) : undefined;
    pintarFijo(fctx, lienzo.ancho, lienzo.alto, dpr, lineas, colores, cable && origenCable ? curvaAPunto(origenCable, cable) : null);
    const animar = lineas.some((l) => l.fluye || l.fluyeVuelta) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    const cuadro = (t: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(fijo, 0, 0);
      if (!animar) return;
      pintarPulsos(ctx, dpr, lineas, colores, t);
      raf = requestAnimationFrame(cuadro);
    };
    cuadro(performance.now());
    return () => cancelAnimationFrame(raf);
  }, [lineas, colores, lienzo, cable, cajas]);

  // ---- Coordenadas y búsquedas ----
  const enLienzo = (e: { clientX: number; clientY: number }) => {
    const r = lienzoRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const nodoEn = (x: number, y: number, salvo?: string) => {
    for (const [id, c] of cajas) if (id !== salvo && x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) return id;
    return null;
  };
  const lineaEn = (x: number, y: number) => {
    let mejor: LineaDibujo | null = null;
    let min = RADIO_LINEA;
    for (const l of lineas) {
      const d = distanciaACurva(l.curva, x, y);
      if (d < min) {
        min = d;
        mejor = l;
      }
    }
    return mejor;
  };

  // ---- Acciones sobre la red ----
  const unir = (de: string, a: string) => {
    if (de === a) return;
    const existente = red.lineas.find((l) => (l.de === de && l.a === a) || (l.doble && l.de === a && l.a === de));
    if (existente) setLineaSel({ de: existente.de, a: existente.a }); // ya estaban unidas: se enseña esa línea
    else onCambiar((r) => {
      const nuevas = conectar(r.lineas, de, a);
      return nuevas === r.lineas ? null : { lineas: nuevas };
    });
  };
  const asignar = (nodoId: string, sesionId: string | null) => {
    setMenuHueco(null);
    onCambiar((r) => ({ nodos: r.nodos.map((n) => (n.id === nodoId ? { ...n, sesionId } : n)) }));
    enfocarNodo(nodoId);
  };
  const enfocarNodo = (id: string) => setTimeout(() => lienzoRef.current?.querySelector<HTMLElement>(`[data-nodo="${id}"] .tm-nodo-main`)?.focus(), 0);
  /** Pasa un nodo a la capa de al lado (alternativa a arrastrarlo). Vuelve a colocarse solo. */
  const moverDeCapa = (nodoId: string, paso: -1 | 1) => {
    onCambiar((r) => {
      const nodo = r.nodos.find((n) => n.id === nodoId);
      if (!nodo) return null;
      const capa = nodo.capa + paso;
      const solo = r.nodos.filter((n) => n.capa === nodo.capa).length === 1;
      const ultima = capasEnUso(r.nodos) - 1;
      // No tiene sentido sacar de un extremo al único nodo de esa capa, ni pasar del máximo de capas.
      if (capa < 0 || (capa > ultima && (solo || ultima + 1 >= MAX_CAPAS))) return null;
      return { nodos: compactarCapas(r.nodos.map((n) => (n.id === nodoId ? { ...n, capa, x: null, y: null } : n))) };
    });
    enfocarNodo(nodoId);
  };
  /** Elige la primera línea de un nodo (o la siguiente, si ya había una suya elegida). */
  const lineasDe = (nodoId: string) => red.lineas.filter((l) => l.de === nodoId || l.a === nodoId);
  const siguienteLinea = (nodoId: string) => {
    const suyas = lineasDe(nodoId);
    if (suyas.length === 0) return;
    const i = lineaSel ? suyas.findIndex((l) => l.de === lineaSel.de && l.a === lineaSel.a) : -1;
    const l = suyas[(i + 1) % suyas.length]!;
    setMenuHueco(null);
    setLineaSel({ de: l.de, a: l.a, nodo: nodoId });
  };
  const cerrarMenus = () => {
    setOrigen(null);
    setLineaSel(null);
    setMenuHueco(null);
    abridor.current?.focus();
    abridor.current = null;
  };
  const anadirNodo = (capa: number) => onCambiar((r) => (r.nodos.length >= MAX_NODOS_RED ? null : { nodos: [...r.nodos, { id: crypto.randomUUID(), capa, sesionId: null, x: null, y: null }] }));

  // ---- Arrastrar un nodo o tirar una línea desde su conector ----
  const empezar = (tipo: Gesto['tipo'], id: string) => (e: PE<HTMLElement>) => {
    if (e.button !== 0) return;
    const p = enLienzo(e);
    const c = cajas.get(id);
    if (!c) return;
    gesto.current = { tipo, id, x0: p.x, y0: p.y, dx: c.x + c.w / 2 - p.x, dy: c.y + c.h / 2 - p.y, movido: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const mover = (e: PE<HTMLElement>) => {
    const g = gesto.current;
    if (!g) return;
    const p = enLienzo(e);
    if (!g.movido && Math.hypot(p.x - g.x0, p.y - g.y0) < UMBRAL_ARRASTRE) return;
    g.movido = true;
    if (g.tipo === 'nodo') setArrastre({ id: g.id, cx: p.x + g.dx, cy: p.y + g.dy });
    else setCable({ de: g.id, x: p.x, y: p.y });
  };
  const soltar = (e: PE<HTMLElement>) => {
    const g = gesto.current;
    gesto.current = null;
    if (!g) return;
    if (!g.movido) {
      // Un toque en el conector (sin arrastrar) entra en el modo «conectar»: el siguiente nodo pulsado es el destino.
      if (g.tipo === 'cable') setOrigen((o) => (o === g.id ? null : g.id));
      return;
    }
    // El clic que sigue a un arrastre no cuenta como pulsación. Si se suelta fuera del nodo no llega ningún
    // clic, así que la marca se quita sola enseguida para no tragarse la siguiente pulsación de verdad.
    saltarClick.current = true;
    setTimeout(() => (saltarClick.current = false), 0);
    const p = enLienzo(e);
    if (g.tipo === 'cable') {
      setCable(null);
      const destino = nodoEn(p.x, p.y, g.id);
      if (destino) unir(g.id, destino);
      return;
    }
    const cx = Math.min(lienzo.ancho, Math.max(0, p.x + g.dx));
    const cy = Math.min(lienzo.alto, Math.max(0, p.y + g.dy));
    setArrastre(null);
    onCambiar((r) => {
      const capa = capaEnX(cx, lienzo, capasEnUso(r.nodos));
      return { nodos: compactarCapas(r.nodos.map((n) => (n.id === g.id ? { ...n, capa, x: cx / lienzo.ancho, y: cy / lienzo.alto } : n))) };
    });
  };
  const cancelar = () => {
    gesto.current = null;
    setArrastre(null);
    setCable(null);
  };

  const pulsarNodo = (id: string) => {
    if (saltarClick.current) {
      saltarClick.current = false;
      return;
    }
    if (origen) {
      if (origen !== id) unir(origen, id);
      setOrigen(null);
      return;
    }
    const nodo = red.nodos.find((n) => n.id === id);
    const sesion = sesionDe(nodo?.sesionId ?? null);
    if (sesion) onAbrir(sesion.id);
    else {
      abridor.current = document.activeElement as HTMLElement | null;
      setMenuHueco((m) => (m === id ? null : id));
    }
  };

  const tecla = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && (origen || lineaSel || menuHueco || cable)) {
      e.stopPropagation();
      cerrarMenus();
      cancelar();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && lineaSel && !(e.target instanceof HTMLInputElement)) {
      onCambiar((r) => ({ lineas: quitarLinea(r.lineas, lineaSel.de, lineaSel.a) }));
      cerrarMenus();
    }
  };

  // Los menús flotantes se cierran al pulsar fuera.
  useEffect(() => {
    if (!menuHueco && !lineaSel) return;
    const fuera = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.tm-red-pop') || t === canvasRef.current) return;
      if (menuHueco && t.closest(`[data-nodo="${menuHueco}"]`)) return;
      setMenuHueco(null);
      setLineaSel(null);
    };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [menuHueco, lineaSel]);

  const capas = capasDe(red.nodos);
  const anchoNodo = cajas.values().next().value?.w ?? 0;
  const nombreNodo = (id: string) => {
    const n = red.nodos.find((x) => x.id === id);
    return sesionDe(n?.sesionId ?? null)?.nombre ?? `hueco de la capa ${(n?.capa ?? 0) + 1}`;
  };
  const sel = lineaSel ? red.lineas.find((l) => l.de === lineaSel.de && l.a === lineaSel.a) : undefined;
  const selGeo = sel ? lineas.find((l) => l.clave === claveLinea(sel.de, sel.a)) : undefined;
  const medio = selGeo ? puntoEnCurva(selGeo.curva, 0.5) : null;
  const cajaMenu = menuHueco ? cajas.get(menuHueco) : undefined;

  return (
    <div
      ref={lienzoRef}
      className={`tm-red-lienzo${origen || cable ? ' is-conectando' : ''}${arrastre ? ' is-arrastrando' : ''}`}
      onKeyDown={tecla}
      role="group"
      aria-label={`Red ${red.nombre}: ${capas.join('-')}`}
    >
      {lienzo.ancho > 0 &&
        capas.map((cuantos, capa) => {
          const cx = centroCapa(capa, lienzo, capas.length, anchoNodo);
          return (
            <div key={capa} className="tm-capa" style={{ left: cx - anchoNodo / 2 - 12, width: anchoNodo + 24, top: 0 }}>
              <div className="tm-capa-rotulo" style={{ height: ALTO_ROTULO - 12 }}>
                <strong>Capa {capa + 1}</strong>
                <span>
                  {cuantos} {cuantos === 1 ? 'terminal' : 'terminales'}
                  {capas.length > 1 && capa === 0 && ' · coordina'}
                  {capas.length > 1 && capa === capas.length - 1 && ' · entrega'}
                </span>
                <button type="button" className="tm-icon tm-capa-mas" aria-label={`Añadir un hueco a la capa ${capa + 1}`} title="Añadir un hueco a esta capa" disabled={red.nodos.length >= MAX_NODOS_RED} onClick={() => anadirNodo(capa)}>
                  <Plus size={13} />
                </button>
              </div>
            </div>
          );
        })}

      <canvas
        ref={canvasRef}
        className={`tm-red-canvas${lineaEncima ? ' is-linea' : ''}`}
        aria-hidden
        onPointerMove={(e) => {
          const p = enLienzo(e);
          const clave = lineaEn(p.x, p.y)?.clave ?? null;
          setLineaEncima((actual) => (actual === clave ? actual : clave));
        }}
        onPointerLeave={() => setLineaEncima(null)}
        onPointerDown={(e) => {
          const p = enLienzo(e);
          const l = lineaEn(p.x, p.y);
          const [de, a] = l ? l.clave.split('>') : [];
          setLineaSel(de && a ? { de, a } : null);
          setMenuHueco(null);
          setOrigen(null);
        }}
      />

      {red.nodos.map((n) => {
        const c = cajas.get(n.id);
        if (!c) return null;
        const sesion = sesionDe(n.sesionId);
        return (
          <NodoRedVista
            key={n.id}
            nodoId={n.id}
            capa={n.capa}
            caja={c}
            sesion={sesion}
            enPanel={!!sesion && panel.pila.includes(sesion.id)}
            seleccionada={!!sesion && panel.seleccionada === sesion.id}
            esOrigen={origen === n.id || cable?.de === n.id}
            eligiendoDestino={!!origen && origen !== n.id}
            arrastrando={arrastre?.id === n.id}
            menuAbierto={menuHueco === n.id}
            onPulsar={() => pulsarNodo(n.id)}
            onNodoDown={empezar('nodo', n.id)}
            onCableDown={empezar('cable', n.id)}
            onMove={mover}
            onUp={soltar}
            onCancel={cancelar}
            onConectarTeclado={() => setOrigen((o) => (o === n.id ? null : n.id))}
            onVaciar={() => asignar(n.id, null)}
            onQuitar={() => {
              // El foco pasa a otro nodo de la red para no perderse al desaparecer este.
              const otro = red.nodos.find((x) => x.id !== n.id);
              onCambiar((r) => quitarNodo(r.nodos, r.lineas, n.id));
              if (otro) enfocarNodo(otro.id);
            }}
            lineas={lineasDe(n.id).length}
            onLineas={(e) => {
              abridor.current = e.currentTarget;
              siguienteLinea(n.id);
            }}
            puedeIzquierda={n.capa > 0}
            puedeDerecha={n.capa < capas.length - 1 || (capas[n.capa]! > 1 && capas.length < MAX_CAPAS)}
            onCapa={(paso) => moverDeCapa(n.id, paso)}
            onSoltarSesion={(sesionId) => {
              if (!sesion && libres.some((s) => s.id === sesionId)) asignar(n.id, sesionId);
            }}
          />
        );
      })}

      {menuHueco && cajaMenu && (
        <div className="tm-red-pop tm-red-menu" role="group" aria-label="Rellenar el hueco" style={{ left: Math.min(cajaMenu.x, Math.max(0, lienzo.ancho - 232)), top: cajaMenu.y + cajaMenu.h + 6 > lienzo.alto - 150 ? Math.max(0, cajaMenu.y - 150) : cajaMenu.y + cajaMenu.h + 6 }}>
          <button type="button" className="tm-red-op is-main" autoFocus disabled={!puedeCrear} onClick={() => { setMenuHueco(null); onNuevaEnNodo(menuHueco); }}>
            <Plus size={14} aria-hidden /> Nueva terminal aquí
          </button>
          {!puedeCrear && <p className="tm-red-nota">Ya está el máximo de terminales abiertas.</p>}
          {libres.length > 0 && <h3>O una que ya está abierta</h3>}
          <div className="tm-red-lista">
            {libres.map((s) => (
              <button key={s.id} type="button" className="tm-red-op" onClick={() => asignar(menuHueco, s.id)}>
                <span className={`tm-dot is-${s.estado}`} aria-hidden /> <span>{s.nombre}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {sel && medio && (
        <div className="tm-red-pop tm-red-linea" role="group" aria-label="Línea seleccionada" style={{ left: Math.min(Math.max(8, medio.x - 110), Math.max(8, lienzo.ancho - 228)), top: Math.min(medio.y + 12, Math.max(0, lienzo.alto - 84)) }}>
          <p>
            {nombreNodo(sel.de)} {sel.doble ? '↔' : '→'} {nombreNodo(sel.a)}
          </p>
          <div>
            <button type="button" className="tm-red-op" autoFocus key={`${sel.de}>${sel.a}`} aria-pressed={sel.doble} onClick={() => onCambiar((r) => ({ lineas: alternarDoble(r.lineas, sel.de, sel.a) }))}>
              <ArrowLeftRight size={14} aria-hidden /> Doble sentido
            </button>
            <button
              type="button"
              className="tm-red-op"
              disabled={sel.doble}
              onClick={() => {
                onCambiar((r) => ({ lineas: invertirLinea(r.lineas, sel.de, sel.a) }));
                setLineaSel({ de: sel.a, a: sel.de, nodo: lineaSel?.nodo });
              }}
            >
              <Repeat2 size={14} aria-hidden /> Invertir
            </button>
            <button
              type="button"
              className="tm-red-op is-danger"
              onClick={() => {
                onCambiar((r) => ({ lineas: quitarLinea(r.lineas, sel.de, sel.a) }));
                cerrarMenus();
              }}
            >
              <Trash2 size={14} aria-hidden /> Borrar
            </button>
            {lineaSel?.nodo && lineasDe(lineaSel.nodo).length > 1 && (
              <button type="button" className="tm-red-op" onClick={() => siguienteLinea(lineaSel.nodo!)}>
                <ChevronRight size={14} aria-hidden /> Siguiente línea de este nodo
              </button>
            )}
          </div>
        </div>
      )}

      <p className="tm-red-estado" role="status">
        {origen ? `Elige la terminal de destino para la línea desde «${nombreNodo(origen)}» (Esc para cancelar).` : ''}
      </p>
    </div>
  );
}
