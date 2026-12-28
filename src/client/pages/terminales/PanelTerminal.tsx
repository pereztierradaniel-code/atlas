// Una terminal del panel derecho: cabecera plegable (decisión 19) con los detalles y las acciones,
// y debajo la terminal real. Cerrar el panel solo la oculta: el proceso sigue en marcha.

import { AppWindow, CheckCheck, ChevronDown, ChevronRight, CirclePlay, ListChecks, OctagonX, Pencil, Square, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { ESFUERZOS, ESTADOS_FINALES, botonPorId, proveedorPorId, type TerminalResumen } from '@shared/terminales';
import { nombreProyecto, TEXTO_ESTADO } from './interfaz';
import { Progreso } from './Progreso';
import type { CanalSalidas } from './canalSalidas';
import { SelectorTarea } from './SelectorTarea';
import { TerminalVista } from './TerminalVista';
import { accionesTarea, type TareaBreve } from './useTareas';
import type { Tema } from './temas';
import { accionesTerminal } from './useTerminales';

interface Props {
  sesion: TerminalResumen;
  canal: CanalSalidas;
  tema: Tema;
  seleccionada: boolean;
  /** En modo pestañas, las de atrás siguen montadas (no pierden la salida) pero no se ven. */
  oculta?: boolean;
  onSeleccionar: () => void;
  onOcultar: () => void;
  onError: (msg: string) => void;
  /** Tareas del dashboard (paso 7) y aviso para releerlas tras marcar una como hecha. */
  tareas?: readonly TareaBreve[];
  onTareas?: () => void;
  /** Abre la web de esta terminal en la vista previa (solo si ha sacado alguna). */
  onVistaPrevia?: (url: string) => void;
}

const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export function PanelTerminal({ sesion: s, canal, tema, seleccionada, oculta = false, onSeleccionar, onOcultar, onError, tareas = [], onTareas, onVistaPrevia }: Props) {
  const [abierta, setAbierta] = useState(false);
  const [editando, setEditando] = useState(false);
  const [nombre, setNombre] = useState(s.nombre);
  const [ocupada, setOcupada] = useState(false);
  const final = ESTADOS_FINALES.includes(s.estado);
  const reanudable = !!proveedorPorId(s.proveedor)?.reanudable;
  const boton = botonPorId(s.botonId);
  const web = s.servidores?.[0]; // un servidor antiguo aún no manda la lista
  const tarea = s.taskId ? tareas.find((t) => t.id === s.taskId) ?? null : null;
  const tareaAbierta = !!tarea && (tarea.status === 'pendiente' || tarea.status === 'en_progreso');

  const accion = (fn: () => Promise<unknown>) => async () => {
    setOcupada(true);
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setOcupada(false);
    }
  };

  const guardarNombre = async () => {
    setEditando(false);
    const limpio = nombre.trim();
    if (!limpio || limpio === s.nombre) return setNombre(s.nombre);
    await accion(() => accionesTerminal.renombrar(s.id, limpio))();
  };

  const terminar = () => {
    if (window.confirm(`¿Terminar «${s.nombre}»? Se cierra el proceso y todo lo que cuelga de él.`)) void accion(() => accionesTerminal.terminar(s.id))();
  };

  return (
    <section
      id={`tm-pane-${s.id}`}
      className={`tm-pane${seleccionada ? ' is-sel' : ''}`}
      hidden={oculta}
      aria-label={`Terminal ${s.nombre}`}
      onClick={onSeleccionar}
    >
      <header className="tm-pane-head">
        <button type="button" className="tm-icon" aria-expanded={abierta} aria-label={abierta ? 'Plegar detalles' : 'Ver detalles'} onClick={() => setAbierta((v) => !v)}>
          {abierta ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <span className={`tm-dot is-${s.estado}`} aria-hidden />
        {editando ? (
          <input
            className="tm-rename"
            value={nombre}
            maxLength={60}
            autoFocus
            aria-label="Nombre de la terminal"
            onChange={(e) => setNombre(e.target.value)}
            onBlur={() => void guardarNombre()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void guardarNombre();
              if (e.key === 'Escape') {
                setNombre(s.nombre);
                setEditando(false);
              }
            }}
          />
        ) : (
          <strong className="tm-pane-name" title={s.nombre}>{s.nombre}</strong>
        )}
        <span className="tm-pane-meta">{boton?.etiqueta ?? s.proveedor} · {TEXTO_ESTADO[s.estado]}</span>
        <Progreso sesion={s} compacto />
        {onVistaPrevia && web && (
          <button
            type="button"
            className="tm-icon"
            aria-label="Ver la web en la vista previa"
            title={`Vista previa: ${web}`}
            onClick={(e) => {
              e.stopPropagation();
              onVistaPrevia(web);
            }}
          >
            <AppWindow size={14} />
          </button>
        )}
        {s.taskId && (
          <button
            type="button"
            className={`tm-pane-task${tareaAbierta ? '' : ' is-hecha'}`}
            title={tarea ? `Tarea: ${tarea.title}${tareaAbierta ? '' : ' (hecha)'}` : 'Tarea vinculada (ya no está en el dashboard)'}
            onClick={() => setAbierta(true)}
          >
            <ListChecks size={12} aria-hidden />
            <span>{tarea?.title ?? 'Tarea borrada'}</span>
          </button>
        )}
        <span className="tm-pane-actions">
          {!editando && (
            <button type="button" className="tm-icon" title="Renombrar" aria-label="Renombrar" onClick={() => { setNombre(s.nombre); setEditando(true); }}>
              <Pencil size={13} />
            </button>
          )}
          {s.viva && (
            <>
              <button type="button" className="tm-icon" disabled={ocupada} title="Detener (Ctrl+C)" aria-label="Detener con Ctrl+C" onClick={accion(() => accionesTerminal.detener(s.id))}>
                <Square size={13} />
              </button>
              <button type="button" className="tm-icon is-danger" disabled={ocupada} title="Terminar el proceso" aria-label="Terminar el proceso" onClick={terminar}>
                <OctagonX size={14} />
              </button>
            </>
          )}
          {final && reanudable && (
            <button type="button" className="tm-icon" disabled={ocupada} title="Reanudar la conversación" aria-label="Reanudar" onClick={accion(() => accionesTerminal.reanudar(s.id))}>
              <CirclePlay size={14} />
            </button>
          )}
          {final && (
            <button type="button" className="tm-icon is-danger" disabled={ocupada} title="Quitar de la lista" aria-label="Quitar de la lista" onClick={accion(() => accionesTerminal.borrar(s.id))}>
              <Trash2 size={13} />
            </button>
          )}
          <button type="button" className="tm-icon" title="Ocultar del panel (sigue en marcha)" aria-label="Ocultar del panel" onClick={(e) => { e.stopPropagation(); onOcultar(); }}>
            <X size={14} />
          </button>
        </span>
      </header>
      {abierta && (
        <dl className="tm-pane-details">
          <div><dt>Proyecto</dt><dd title={s.carpeta}>{nombreProyecto(s.carpeta)}</dd></div>
          <div><dt>Carpeta</dt><dd title={s.worktree ?? s.carpeta}>{s.worktree ?? s.carpeta}</dd></div>
          {s.worktree && <div><dt>Worktree</dt><dd>Rama propia (otra terminal ya escribía en este repo)</dd></div>}
          <div><dt>Modelo</dt><dd>{s.modelo ?? 'El de la CLI'}</dd></div>
          {s.esfuerzo && <div><dt>Esfuerzo</dt><dd>{ESFUERZOS.find((n) => n.id === s.esfuerzo)?.etiqueta ?? s.esfuerzo}</dd></div>}
          {s.rol && <div><dt>Rol</dt><dd>{s.rol}</dd></div>}
          <div><dt>Perfil</dt><dd>{s.proveedor === 'powershell' ? '—' : s.perfil?.plantilla ?? 'completo'}</dd></div>
          <div><dt>Abierta</dt><dd>{fecha(s.createdAt)}</dd></div>
          {s.endedAt && <div><dt>Acabó</dt><dd>{fecha(s.endedAt)}{s.exitCode !== null ? ` · código ${s.exitCode}` : ''}</dd></div>}
          {s.aviso && <div className="is-warn"><dt>Aviso</dt><dd>{s.aviso}</dd></div>}
          <div className="tm-pane-hint"><dd>Cerrar con la × solo la oculta del panel; para pararla usa Terminar.</dd></div>
        </dl>
      )}
      {abierta && (
        <div className="tm-pane-tarea">
          <SelectorTarea etiqueta="Tarea" tareas={tareas} valor={s.taskId} disabled={ocupada} onCambio={(id) => void accion(() => accionesTerminal.vincularTarea(s.id, id))()} />
          {tareaAbierta && tarea && (
            <button type="button" className="tm-btn" disabled={ocupada} onClick={accion(async () => { await accionesTarea.hecha(tarea.id); onTareas?.(); })}>
              <CheckCheck size={14} aria-hidden /> Marcar tarea hecha
            </button>
          )}
        </div>
      )}
      <TerminalVista sesionId={s.id} viva={s.viva} canal={canal} tema={tema} enfocada={seleccionada} onFoco={onSeleccionar} onError={onError} />
    </section>
  );
}
