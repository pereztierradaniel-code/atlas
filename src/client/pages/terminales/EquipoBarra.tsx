// Barra del equipo (fase 7, paso 8), entre la barra de la red y el lienzo.
// - Sin equipo en curso: «Encargar tarea» (texto + tarea del dashboard opcional). La tarea no se teclea en las
//   terminales: la capa 1 recibe un aviso fijo y la lee con la herramienta «estado» del MCP equipo.
// - En curso: estado general del equipo (mensajes, entregas) aparte del de cada miembro, y «Terminar equipo».
// - Entregado o detenido: el resultado de cada terminal de la última capa.

import { CheckCircle2, ChevronDown, ChevronUp, Send, Square, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MAX_TAREA_EQUIPO, NOMBRE_ESTADO_EQUIPO, NOMBRE_ROL, type EquipoDeRed } from '@shared/equipo';
import type { RedTerminales } from '@shared/redes';
import type { TerminalResumen } from '@shared/terminales';
import { SelectorTarea } from './SelectorTarea';
import type { TareaBreve } from './useTareas';
import { pedir } from './useTerminales';

interface Props {
  red: RedTerminales;
  equipo: EquipoDeRed | null;
  porId: ReadonlyMap<string, TerminalResumen>;
  tareas: readonly TareaBreve[];
  onAbrir: (sesionId: string) => void;
  avisar: (msg: string) => void;
}

export function EquipoBarra({ red, equipo, porId, tareas, onAbrir, avisar }: Props) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [taskId, setTaskId] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [verEntregas, setVerEntregas] = useState(false);
  const reloj = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(reloj.current), []);
  useEffect(() => {
    setAbierto(false);
    setConfirmar(false);
  }, [red.id]);

  const run = equipo?.run ?? null;
  const enCurso = run?.estado === 'en-curso';
  const nombre = (id: string) => porId.get(id)?.nombre ?? 'terminal quitada';
  const jefesVivos = red.nodos.some((n) => n.capa === 0 && n.sesionId && porId.get(n.sesionId)?.viva);

  const lanzar = async () => {
    const tarea = texto.trim();
    if (!tarea) return;
    setEnviando(true);
    try {
      await pedir('POST', `/api/terminales/redes/${encodeURIComponent(red.id)}/equipo`, { tarea, taskId });
      setAbierto(false);
      setTexto('');
      setTaskId(null);
      avisar('Tarea encargada: la capa 1 la recibe en cuanto esté esperando.');
    } catch (e) {
      avisar((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const terminar = () => {
    if (!confirmar) {
      setConfirmar(true);
      reloj.current = setTimeout(() => setConfirmar(false), 4000);
      return;
    }
    clearTimeout(reloj.current);
    setConfirmar(false);
    pedir('POST', `/api/terminales/redes/${encodeURIComponent(red.id)}/equipo/terminar`).catch((e: Error) => avisar(e.message));
  };

  const mensajes = equipo ? equipo.miembros.reduce((n, m) => n + m.enviados, 0) : 0;
  const entregan = equipo ? equipo.miembros.filter((m) => m.rol === 'entrega' || m.rol === 'solo') : [];

  return (
    <section className="tm-eq" aria-label="Equipo de la red">
      <div className="tm-eq-fila">
        <Users size={15} aria-hidden />
        {run ? (
          <>
            <span className={`tm-eq-estado is-${run.estado}`} role="status">{NOMBRE_ESTADO_EQUIPO[run.estado]}</span>
            <span className="tm-eq-tarea" title={run.tarea}>{run.tarea}</span>
            <span className="tm-eq-cifras">
              {mensajes} {mensajes === 1 ? 'mensaje' : 'mensajes'} · entregas {run.entregas.length}/{entregan.length || '–'}
            </span>
          </>
        ) : (
          <span className="tm-eq-tarea is-vacia">Sin tarea. La capa 1 coordina y la última entrega el resultado.</span>
        )}
        <span className="tm-eq-fin">
          {run && run.entregas.length > 0 && (
            <button type="button" className="tm-btn-ghost" aria-expanded={verEntregas} onClick={() => setVerEntregas((v) => !v)}>
              {verEntregas ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />} Resultado
            </button>
          )}
          {enCurso ? (
            <button type="button" className={`tm-btn-ghost${confirmar ? ' is-danger' : ''}`} title="Da el equipo por terminado; las terminales siguen abiertas" onClick={terminar}>
              <Square size={13} aria-hidden /> {confirmar ? '¿Seguro? Pulsa otra vez' : 'Terminar equipo'}
            </button>
          ) : (
            <button
              type="button"
              className="tm-btn"
              aria-expanded={abierto}
              disabled={!jefesVivos}
              title={jefesVivos ? 'Encargar una tarea a esta red' : 'Pon una terminal en marcha en la capa 1'}
              onClick={() => setAbierto((v) => !v)}
            >
              <Send size={14} aria-hidden /> Encargar tarea
            </button>
          )}
        </span>
      </div>

      {abierto && !enCurso && (
        <form
          className="tm-eq-form"
          onSubmit={(e) => {
            e.preventDefault();
            void lanzar();
          }}
          onKeyDown={(e) => e.key === 'Escape' && setAbierto(false)}
        >
          <label className="tm-field">
            <span>Tarea del equipo</span>
            <textarea value={texto} maxLength={MAX_TAREA_EQUIPO} rows={3} autoFocus placeholder="Qué tiene que hacer el equipo y qué debe entregar." onChange={(e) => setTexto(e.target.value)} />
            <small>La capa 1 la lee con la herramienta «estado»; nunca se teclea en las terminales.</small>
          </label>
          <SelectorTarea etiqueta="Tarea del dashboard (opcional)" tareas={tareas} valor={taskId} onCambio={setTaskId} />
          <div className="tm-eq-acciones">
            <button type="button" className="tm-btn-ghost" onClick={() => setAbierto(false)}>Cancelar</button>
            <button type="submit" className="tm-btn" disabled={enviando || !texto.trim()}><Send size={14} aria-hidden /> {enviando ? 'Encargando…' : 'Encargar'}</button>
          </div>
        </form>
      )}

      {equipo && (enCurso || verEntregas) && (
        <ul className="tm-eq-miembros" aria-label="Miembros del equipo">
          {equipo.miembros.map((m) => {
            const s = porId.get(m.sesionId);
            return (
              <li key={m.nodoId}>
                <button type="button" className="tm-red-chip tm-eq-miembro" title={`Capa ${m.capa + 1} · ${NOMBRE_ROL[m.rol]}. Pulsa para abrirla.`} onClick={() => onAbrir(m.sesionId)}>
                  <span className={`tm-dot is-${s?.estado ?? 'perdida'}`} aria-hidden />
                  <span className="tm-eq-nombre">{nombre(m.sesionId)}</span>
                  <em>{NOMBRE_ROL[m.rol]}</em>
                  {m.sinLeer > 0 && <span className="tm-badge" aria-label={`${m.sinLeer} sin leer`}>{m.sinLeer}</span>}
                  {m.entregado && <CheckCircle2 size={13} aria-label="Ha entregado" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {run && verEntregas && run.entregas.length > 0 && (
        <div className="tm-eq-entregas">
          {run.entregas.map((e) => (
            <article key={e.sesionId}>
              <h3>{nombre(e.sesionId)} · {new Date(e.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</h3>
              <pre>{e.texto}</pre>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
