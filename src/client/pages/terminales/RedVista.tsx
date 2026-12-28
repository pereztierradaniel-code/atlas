// Modo «Equipo»: la red de terminales. Arriba, la barra de la red (cuál se ve, su nombre, añadir capa,
// recolocar, guardar como plantilla, borrar); en el centro, el lienzo; abajo, las terminales abiertas que
// aún no están en ninguna red, para arrastrarlas a un hueco.

import { BookmarkPlus, Check, LayoutTemplate, Network, Pencil, Plus, Rows3, Trash2, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_CAPAS, MAX_NODOS_RED, capasDe, type RedTerminales } from '@shared/redes';
import type { TerminalResumen } from '@shared/terminales';
import type { Panel } from './interfaz';
import { EquipoBarra } from './EquipoBarra';
import { NuevaRed } from './NuevaRed';
import { TIPO_ARRASTRE_SESION } from './red';
import { RedLienzo } from './RedLienzo';
import type { Tema } from './temas';
import { sesionesEnRedes, type UsoRedes } from './useRedes';
import type { TareaBreve } from './useTareas';
import type { EstadoEquipos } from './useTerminales';

interface Props {
  uso: UsoRedes;
  redId: string | null;
  onElegirRed: (id: string | null) => void;
  sesiones: readonly TerminalResumen[];
  porId: ReadonlyMap<string, TerminalResumen>;
  panel: Panel;
  tema: Tema;
  puedeCrear: boolean;
  onAbrir: (sesionId: string) => void;
  /** Abre «Nueva terminal»; al crearla se llama a `alCrear` con ella. */
  onNuevaTerminal: (alCrear: (s: TerminalResumen) => void) => void;
  avisar: (msg: string) => void;
  /** Equipos y mensajes recientes (paso 8). */
  equipo: EstadoEquipos;
  tareas: readonly TareaBreve[];
}

export function RedVista({ uso, redId, onElegirRed, sesiones, porId, panel, tema, puedeCrear, onAbrir, onNuevaTerminal, avisar, equipo, tareas }: Props) {
  const { redes, plantillas, cargado, error } = uso;
  const red = redes.find((r) => r.id === redId) ?? redes[0] ?? null;
  const [dialogo, setDialogo] = useState(false);
  const [renombrando, setRenombrando] = useState(false);
  const [nombrePlantilla, setNombrePlantilla] = useState<string | null>(null);
  const [confirmarBorrado, setConfirmarBorrado] = useState(false);
  const relojBorrado = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(relojBorrado.current), []);
  useEffect(() => {
    setRenombrando(false);
    setNombrePlantilla(null);
    setConfirmarBorrado(false);
  }, [red?.id]);

  const libres = useMemo(() => {
    const usadas = sesionesEnRedes(redes);
    return sesiones.filter((s) => !usadas.has(s.id));
  }, [redes, sesiones]);

  const crear = async (datos: { nombre?: string; capas?: number[]; plantillaId?: string }): Promise<RedTerminales> => {
    const nueva = await uso.crear(datos);
    onElegirRed(nueva.id);
    return nueva;
  };

  if (error && !cargado) {
    return (
      <div className="tm-empty" role="alert">
        <h2>No se pudieron cargar las redes</h2>
        <p>{error}</p>
        <button type="button" className="tm-btn" onClick={uso.recargar}>Reintentar</button>
      </div>
    );
  }
  if (!cargado) return <div className="tm-red-cargando" aria-busy="true" aria-label="Cargando la red" />;

  const dialogoNueva = dialogo && <NuevaRed plantillas={plantillas} onCrear={crear} onBorrarPlantilla={uso.borrarPlantilla} onCerrar={() => setDialogo(false)} />;

  if (!red) {
    return (
      <div className="tm-empty tm-red-inicio">
        <Network size={28} aria-hidden />
        <h2>Crea tu primera red de terminales</h2>
        <p>Las terminales se reparten en capas: la primera coordina, la última entrega. La red nace con huecos vacíos y los rellenas tú, uno a uno.</p>
        <div className="tm-red-rapidas">
          {plantillas.filter((p) => p.fija).map((p) => (
            <button key={p.id} type="button" className="tm-btn-ghost" onClick={() => crear({ plantillaId: p.id }).catch((e: Error) => avisar(e.message))}>
              {p.capas.join('-')}
            </button>
          ))}
          <button type="button" className="tm-btn" onClick={() => setDialogo(true)}><Plus size={15} aria-hidden /> Otra forma</button>
        </div>
        {dialogoNueva}
      </div>
    );
  }

  const capas = capasDe(red.nodos);
  const mensajesRed = equipo.mensajes.filter((m) => m.redId === red.id);
  const ocupados = red.nodos.filter((n) => n.sesionId && porId.has(n.sesionId)).length;
  const cambiar = (fn: Parameters<UsoRedes['cambiar']>[1]) => uso.cambiar(red.id, fn);
  const hayMovidos = red.nodos.some((n) => n.x !== null);
  const llena = red.nodos.length >= MAX_NODOS_RED;

  const guardarPlantilla = () => {
    const nombre = (nombrePlantilla ?? '').trim();
    setNombrePlantilla(null);
    uso.guardarPlantilla(red.id, nombre || capas.join('-')).then(
      (p) => avisar(`Plantilla «${p.nombre}» guardada. La tienes en «Nueva red».`),
      (e: Error) => avisar(e.message),
    );
  };
  const borrar = () => {
    if (!confirmarBorrado) {
      setConfirmarBorrado(true);
      relojBorrado.current = setTimeout(() => setConfirmarBorrado(false), 4000);
      return;
    }
    clearTimeout(relojBorrado.current);
    setConfirmarBorrado(false);
    uso.borrar(red.id).then(() => onElegirRed(null), (e: Error) => avisar(e.message));
  };

  return (
    <div className="tm-red">
      <div className="tm-red-barra" role="toolbar" aria-label="Red de terminales">
        {renombrando ? (
          <input
            className="tm-rename tm-red-nombre"
            aria-label="Nombre de la red"
            defaultValue={red.nombre}
            maxLength={40}
            autoFocus
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = red.nombre;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const nombre = e.target.value.replace(/\s+/g, ' ').trim();
              setRenombrando(false);
              if (nombre && nombre !== red.nombre) cambiar(() => ({ nombre }));
            }}
          />
        ) : (
          <>
            <select className="tm-red-select" aria-label="Red que se ve" value={red.id} onChange={(e) => onElegirRed(e.target.value)}>
              {redes.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
            </select>
            <button type="button" className="tm-icon" aria-label="Cambiar el nombre de la red" title="Cambiar el nombre" onClick={() => setRenombrando(true)}><Pencil size={14} /></button>
          </>
        )}
        <span className="tm-red-forma" title="Terminales por capa · huecos ocupados">
          {capas.join('-') || 'vacía'} <em>· {ocupados}/{red.nodos.length} ocupados</em>
        </span>

        <span className="tm-red-barra-fin">
          <button type="button" className="tm-btn-ghost" disabled={llena || capas.length >= MAX_CAPAS} title={llena ? `Máximo ${MAX_NODOS_RED} terminales` : 'Añadir una capa al final con un hueco'} onClick={() => cambiar((r) => ({ nodos: [...r.nodos, { id: crypto.randomUUID(), capa: capasDe(r.nodos).length, sesionId: null, x: null, y: null }] }))}>
            <Rows3 size={14} aria-hidden /> Capa
          </button>
          <button type="button" className="tm-btn-ghost" disabled={!hayMovidos} title="Volver a colocar los nodos por capas" onClick={() => cambiar((r) => ({ nodos: r.nodos.map((n) => ({ ...n, x: null, y: null })) }))}>
            <Wand2 size={14} aria-hidden /> Recolocar
          </button>
          <span className="tm-pop-wrap">
            <button type="button" className="tm-btn-ghost" aria-expanded={nombrePlantilla !== null} disabled={red.nodos.length === 0} onClick={() => setNombrePlantilla((v) => (v === null ? capas.join('-') : null))}>
              <BookmarkPlus size={14} aria-hidden /> Guardar plantilla
            </button>
            {nombrePlantilla !== null && (
              <form
                className="tm-pop tm-red-plantilla"
                onSubmit={(e) => {
                  e.preventDefault();
                  guardarPlantilla();
                }}
                onKeyDown={(e) => e.key === 'Escape' && setNombrePlantilla(null)}
              >
                <label className="tm-field">
                  <span>Nombre de la plantilla</span>
                  <input className="tm-rename" value={nombrePlantilla} maxLength={40} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setNombrePlantilla(e.target.value)} />
                  <small>Guarda las capas y las líneas, no las terminales.</small>
                </label>
                <button type="submit" className="tm-btn"><Check size={14} aria-hidden /> Guardar</button>
              </form>
            )}
          </span>
          <button type="button" className={`tm-btn-ghost${confirmarBorrado ? ' is-danger' : ''}`} title="Borra la red; las terminales siguen abiertas" onClick={borrar}>
            <Trash2 size={14} aria-hidden /> {confirmarBorrado ? '¿Seguro? Pulsa otra vez' : 'Borrar red'}
          </button>
          <button type="button" className="tm-btn" onClick={() => setDialogo(true)}><LayoutTemplate size={14} aria-hidden /> Nueva red</button>
        </span>
      </div>

      <EquipoBarra red={red} equipo={equipo.equipos[red.id] ?? null} porId={porId} tareas={tareas} onAbrir={onAbrir} avisar={avisar} />

      <div className="tm-red-scroll">
        {red.nodos.length === 0 ? (
          <div className="tm-empty">
            <h2>Esta red no tiene nodos</h2>
            <p>Añade una capa para empezar, o bórrala y crea otra desde una plantilla.</p>
          </div>
        ) : (
          <RedLienzo
            red={red}
            porId={porId}
            panel={panel}
            tema={tema}
            libres={libres}
            puedeCrear={puedeCrear}
            onCambiar={cambiar}
            onAbrir={onAbrir}
            mensajes={mensajesRed}
            onNuevaEnNodo={(nodoId) => onNuevaTerminal((s) => uso.cambiar(red.id, (r) => ({ nodos: r.nodos.map((n) => (n.id === nodoId && !n.sesionId ? { ...n, sesionId: s.id } : n)) })))}
          />
        )}
      </div>

      <div className="tm-red-libres" aria-label="Terminales sin red">
        <strong>Sin red</strong>
        {libres.length === 0 ? (
          <span className="tm-red-nota">Todas las terminales abiertas están en una red.</span>
        ) : (
          <>
            {libres.map((s) => (
              <button
                key={s.id}
                type="button"
                className="tm-red-chip"
                draggable
                title="Arrástrala a un hueco, o pulsa para abrirla en el panel"
                onDragStart={(e) => {
                  e.dataTransfer.setData(TIPO_ARRASTRE_SESION, s.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => onAbrir(s.id)}
              >
                <span className={`tm-dot is-${s.estado}`} aria-hidden /> {s.nombre}
              </button>
            ))}
            <span className="tm-red-nota">Arrastra una a un hueco.</span>
          </>
        )}
      </div>

      {dialogoNueva}
    </div>
  );
}
