// Un nodo de la red: una terminal en miniatura (estado, nombre, modelo y sus últimas líneas en vivo) o un
// hueco vacío por rellenar. Se arrastra para moverlo, y de su conector (el punto del borde derecho) sale
// una línea hacia otro nodo; con el teclado, el conector entra en el modo «conectar».

import { ChevronLeft, ChevronRight, Eraser, Plus, Spline, X } from 'lucide-react';
import type { DragEvent, MouseEvent, PointerEvent as PE } from 'react';
import { botonPorId, type TerminalResumen } from '@shared/terminales';
import { TEXTO_ESTADO } from './interfaz';
import { TIPO_ARRASTRE_SESION, type Caja } from './red';

interface Props {
  nodoId: string;
  capa: number;
  caja: Caja;
  sesion: TerminalResumen | null;
  enPanel: boolean;
  seleccionada: boolean;
  esOrigen: boolean;
  eligiendoDestino: boolean;
  arrastrando: boolean;
  menuAbierto: boolean;
  onPulsar: () => void;
  onNodoDown: (e: PE<HTMLElement>) => void;
  onCableDown: (e: PE<HTMLElement>) => void;
  onMove: (e: PE<HTMLElement>) => void;
  onUp: (e: PE<HTMLElement>) => void;
  onCancel: () => void;
  onConectarTeclado: () => void;
  onVaciar: () => void;
  onQuitar: () => void;
  /** Cuántas líneas tocan este nodo y cómo elegirlas sin ratón. */
  lineas: number;
  onLineas: (e: MouseEvent<HTMLButtonElement>) => void;
  puedeIzquierda: boolean;
  puedeDerecha: boolean;
  onCapa: (paso: -1 | 1) => void;
  onSoltarSesion: (sesionId: string) => void;
}

export function NodoRedVista(p: Props) {
  const { sesion: s, caja } = p;
  const boton = s ? botonPorId(s.botonId) : undefined;
  const nombre = s ? s.nombre : `Hueco de la capa ${p.capa + 1}`;
  const etiqueta = p.eligiendoDestino
    ? `Conectar con ${nombre}`
    : s
      ? `${s.nombre}, ${TEXTO_ESTADO[s.estado]}, ${boton?.etiqueta ?? s.proveedor}, capa ${p.capa + 1}. Abrir en el panel`
      : `Hueco vacío de la capa ${p.capa + 1}. Asignar una terminal`;
  const clases = ['tm-nodo', s ? `is-${s.estado}` : 'is-hueco', p.enPanel && 'is-open', p.seleccionada && 'is-sel', p.esOrigen && 'is-origen', p.arrastrando && 'is-arrastrado', caja.h < 64 && 'is-bajo']
    .filter(Boolean)
    .join(' ');
  const arrastreSesion = (e: DragEvent) => e.dataTransfer.types.includes(TIPO_ARRASTRE_SESION);

  return (
    <div
      className={clases}
      data-nodo={p.nodoId}
      style={{ left: caja.x, top: caja.y, width: caja.w, height: caja.h }}
      onDragOver={(e) => {
        if (!s && arrastreSesion(e)) e.preventDefault();
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(TIPO_ARRASTRE_SESION);
        if (!id) return;
        e.preventDefault();
        p.onSoltarSesion(id);
      }}
    >
      <button
        type="button"
        className="tm-nodo-main"
        aria-label={etiqueta}
        aria-expanded={s ? undefined : p.menuAbierto}
        aria-pressed={s ? p.enPanel : undefined}
        onClick={p.onPulsar}
        onPointerDown={p.onNodoDown}
        onPointerMove={p.onMove}
        onPointerUp={p.onUp}
        onPointerCancel={p.onCancel}
        onLostPointerCapture={p.onCancel}
      >
        {s ? (
          <>
            <span className="tm-nodo-top">
              <span className={`tm-dot is-${s.estado}`} aria-hidden />
              <strong>{s.nombre}</strong>
              <i className={`tm-prov-dot is-${s.proveedor}`} title={boton?.etiqueta ?? s.proveedor} />
            </span>
            <span className="tm-nodo-estado">{TEXTO_ESTADO[s.estado]}</span>
            <span className="tm-nodo-vista" aria-hidden>
              {s.vista.length ? s.vista.slice(-4).join('\n') : s.viva ? 'Arrancando…' : 'Sin salida reciente'}
              {s.viva && <i className="tm-nodo-cursor" />}
            </span>
          </>
        ) : (
          <span className="tm-nodo-vacio">
            <Plus size={15} aria-hidden />
            <span>Terminal</span>
          </span>
        )}
      </button>

      <span className="tm-nodo-acciones">
        <button type="button" className="tm-icon" aria-label={`Pasar ${nombre} a la capa anterior`} title="Pasar a la capa anterior" disabled={!p.puedeIzquierda} onClick={() => p.onCapa(-1)}>
          <ChevronLeft size={12} />
        </button>
        <button type="button" className="tm-icon" aria-label={`Pasar ${nombre} a la capa siguiente`} title="Pasar a la capa siguiente" disabled={!p.puedeDerecha} onClick={() => p.onCapa(1)}>
          <ChevronRight size={12} />
        </button>
        <button type="button" className="tm-icon" aria-label={`Líneas de ${nombre}: ${p.lineas}. Elegir una para cambiarla o borrarla`} title="Elegir una línea de este nodo" disabled={p.lineas === 0} onClick={p.onLineas}>
          <Spline size={12} />
        </button>
        {s && (
          <button type="button" className="tm-icon" aria-label={`Sacar ${s.nombre} de este nodo (la terminal sigue abierta)`} title="Dejar el hueco vacío (la terminal sigue abierta)" onClick={p.onVaciar}>
            <Eraser size={12} />
          </button>
        )}
        <button type="button" className="tm-icon is-danger" aria-label={`Quitar el nodo «${nombre}» de la red`} title="Quitar este nodo de la red" onClick={p.onQuitar}>
          <X size={12} />
        </button>
      </span>

      <button
        type="button"
        className="tm-nodo-puerto"
        aria-label={`Tirar una línea desde ${nombre}`}
        aria-pressed={p.esOrigen}
        title="Arrastra hasta otro nodo para conectarlos (o pulsa y elige el destino)"
        onPointerDown={p.onCableDown}
        onPointerMove={p.onMove}
        onPointerUp={p.onUp}
        onPointerCancel={p.onCancel}
        onLostPointerCapture={p.onCancel}
        onClick={(e) => {
          // Con ratón lo resuelve el gesto (pointerup); esto es solo para Enter o Espacio.
          if (e.detail === 0) p.onConectarTeclado();
        }}
      />
    </div>
  );
}
