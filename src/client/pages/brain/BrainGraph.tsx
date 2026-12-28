// Pantalla de la araña: cada proyecto o carpeta principal del cerebro es una nebulosa 3D y la araña camina por ellas
// hasta la nota que Claude lee, edita o busca (o la que eliges). La escena vive en ./arana; aquí solo se le pasan los
// datos. La colocación de las estructuras se guarda en el navegador para que no se muevan al añadir carpetas.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Tono } from './arana/cuerpo';
import { EscenaArana, type Distancia } from './arana/escena';
import type { Disposicion } from './arana/terreno';
import type { GraphNote } from './graph';
import { destino } from './world';

interface Props {
  notes: GraphNote[];
  /** Nota o carpeta a la que debe ir la arana (la ultima que ha leido Claude o la que has elegido). */
  target: string | null;
  selected: string | null;
  /** Notas que ha tocado la arana, en orden: la ultima es donde se queda. */
  visited: string[];
  /** Ya ha llegado el historial de la arana (el recorrido de la sesion anterior se coloca entonces). */
  historyReady?: boolean;
  focusFolder: string | null;
  onSelect: (path: string) => void;
  /** Lo último que hace Claude: cambia el color de las pisadas y del hilo. `ts` distingue dos lecturas de la misma nota. */
  activity?: { kind: Tono; ts: string } | null;
  /** Ventana pequeña del Inicio: cámara algo más lejos y sin botones. */
  compact?: boolean;
}

/** Preferencia «reducir movimiento» del sistema, atenta a cambios. */
function useReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

const LAYOUT_KEY = 'personal-os.brain-layout.v2';
function loadLayout(): Disposicion {
  try {
    const raw = window.localStorage.getItem(LAYOUT_KEY);
    const data = raw ? (JSON.parse(raw) as unknown) : null;
    return data && typeof data === 'object' ? (data as Disposicion) : {};
  } catch {
    return {};
  }
}
function saveLayout(layout: Disposicion): void {
  try {
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...loadLayout(), ...layout }));
  } catch {
    /* sin almacenamiento: el mapa se recalcula igual cada vez */
  }
}

const DISTANCIAS: [Distancia, string][] = [
  ['cerca', 'Cerca'],
  ['media', 'Media'],
  ['todo', 'Todo'],
];

export function BrainGraph({ notes, target, selected, visited, historyReady = true, focusFolder, onSelect, activity = null, compact = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [escena, setEscena] = useState<EscenaArana | null>(null);
  const [sin3d, setSin3d] = useState(false);
  const [distancia, setDistancia] = useState<Distancia>('media');
  const elegir = useRef(onSelect);
  elegir.current = onSelect;
  const colocada = useRef(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el || sin3d) return;
    let nueva: EscenaArana;
    try {
      nueva = new EscenaArana(el, { disposicion: loadLayout(), escala: compact ? 1.25 : 1, reducido: reduced, alElegir: (path) => elegir.current(path), alPerder: () => setSin3d(true) });
    } catch {
      setSin3d(true);
      return;
    }
    colocada.current = false;
    setEscena(nueva);
    return () => {
      setEscena(null);
      nueva.cerrar();
    };
  }, [reduced, compact, sin3d]);

  useEffect(() => {
    if (!escena || !notes.length) return;
    const layout = escena.ponerNotas(notes);
    if (layout) saveLayout(layout);
  }, [escena, notes]);

  const read = useMemo(() => new Set(visited), [visited]);
  useEffect(() => escena?.ponerLeidas(read), [escena, read]);
  useEffect(() => escena?.enfocar(focusFolder), [escena, focusFolder]);
  useEffect(() => escena?.alejar(distancia), [escena, distancia]);

  // La araña va a lo último que lee Claude o a lo que eliges; si es una carpeta, a su nota mayor. La primera vez
  // (al llegar el historial) aparece directamente donde leyó por última vez.
  const last = visited.at(-1) ?? null;
  const conNotas = notes.length > 0;
  const goal = useMemo(() => destino(notes, target, last, selected), [notes, target, last, selected]);
  useEffect(() => {
    if (!escena || !conNotas || !historyReady) return;
    if (goal) escena.irA(goal, activity?.kind ?? 'read', !colocada.current);
    colocada.current = true;
  }, [escena, goal, conNotas, historyReady, activity?.kind, activity?.ts]);

  useEffect(() => {
    escena?.describir(`Pantalla de la araña: cada proyecto o carpeta del cerebro es una nebulosa y la araña camina sobre ellas${goal ? `; ahora está en ${goal}` : ''}. ${compact ? 'Usa «Abrir» para verlo entero y elegir una nota' : 'Usa el índice para elegir una nota con el teclado'}.`);
  }, [escena, goal, compact]);

  if (sin3d) return <p className="arana-sin3d">Este navegador no puede mostrar la araña en 3D. El índice y el resto de la página funcionan igual.</p>;
  return (
    <>
      <div ref={wrap} className="brain-canvas" />
      {!compact && (
        <div className="seg-vista arana-distancia" role="group" aria-label="Distancia de la cámara">
          {DISTANCIAS.map(([d, texto]) => (
            <button key={d} type="button" aria-pressed={distancia === d} onClick={() => {
                setDistancia(d);
                escena?.alejar(d); // también si ya estaba elegida: deshace el zoom hecho con Ctrl y la rueda
              }}>
              {texto}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
