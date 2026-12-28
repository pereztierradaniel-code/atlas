import { Power } from 'lucide-react';
import type { AtlasNotice, AtlasSnapshot } from '@shared/atlas';
import { filasSistema, type SistemaEstado } from '@shared/sistema';
import { useEffect, useState, type ReactNode } from 'react';
import { mockTasks } from './mock';
import { usePrivacy } from './privacy';

/** Oyentes de fps: BrainCore los avisa y solo se repinta la cifra, no toda la pantalla. */
export type FpsSink = Set<(fps: number) => void>;

/** Telemetría del panel «03 Núcleo». */
export interface CoreTelemetry {
  state: string;
  engine: string;
  voice: string;
  fpsSink: FpsSink;
}

export function FpsText({ sink, unit = 'FPS' }: { sink: FpsSink; unit?: string }) {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    sink.add(setFps);
    return () => {
      sink.delete(setFps);
    };
  }, [sink]);
  return <>{fps > 0 ? `${fps} ${unit}` : '—'}</>;
}

export interface LeftColumnProps {
  data?: AtlasSnapshot | null;
  /** Rendimiento del portátil; null mientras no se sabe. */
  sistema?: SistemaEstado | null;
  core?: CoreTelemetry;
  onToggleTask?: (id: string, done: boolean) => void;
  onTerminals?: () => void;
  onOffice?: () => void;
  /** Pulsar un aviso de la oficina: se marca como visto y abre su piso. */
  onAviso?: (aviso: AtlasNotice) => void;
  onQuit?: () => void;
  /** Primer botón de la barra de acciones (Ajustes, con su abanico y lanzador). */
  settings?: ReactNode;
}

interface Row {
  id: string;
  /** id de la tarea (null si es un evento o un ejemplo: no se puede marcar). */
  taskId: string | null;
  title: string;
  time?: string;
  done: boolean;
}

/** Eventos con hora y tareas de hoy en una sola lista (reales si hay datos, de ejemplo si no). */
function todayRows(data: AtlasSnapshot | null): { rows: Row[]; done: number; total: number } {
  if (!data) {
    const rows = mockTasks.map((t) => ({ id: String(t.id), taskId: null, title: t.title, time: t.time, done: t.done }));
    return { rows, done: rows.filter((r) => r.done).length, total: rows.length };
  }
  const events = data.events.map((e) => ({ id: `e${e.id}`, taskId: null, title: e.title, time: e.time ?? undefined, done: false }));
  // Las de otro día (o atrasadas) enseñan su fecha «20/11»; las de hoy, la hora; las sin fecha, nada.
  const label = (t: AtlasSnapshot['tasks'][number]) =>
    t.date && t.date !== data.today ? `${t.date.slice(8, 10)}/${t.date.slice(5, 7)}` : (t.time ?? undefined);
  const tasks = data.tasks.map((t) => ({ id: `t${t.id}`, taskId: t.id, title: t.title, time: label(t), done: t.done }));
  return { rows: [...events, ...tasks], ...data.stats };
}

/** Barra por segmentos: uno por tarea (máximo 24 para que no queden hilos). */
function Segments({ done, total }: { done: number; total: number }) {
  const n = Math.min(Math.max(total, 1), 24);
  const on = total > 0 ? Math.round((done / total) * n) : 0;
  return (
    <div className="at-seg" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < on ? 'on' : undefined} />
      ))}
    </div>
  );
}

export function LeftColumn({ data = null, sistema = null, core, onToggleTask, onTerminals, onOffice, onAviso, onQuit, settings }: LeftColumnProps) {
  const p = usePrivacy();
  const { rows, done, total } = todayRows(data);
  // Los 2 avisos más recientes de la oficina (el más nuevo arriba).
  const avisos = (data?.avisos ?? []).slice(-2).reverse();
  return (
    <aside className="at-col at-left" aria-label="Tareas, portátil y núcleo">
      <section className="at-panel at-tasks" tabIndex={0} aria-label="Tareas y eventos de hoy">
        <h2 className="at-label">
          <i>01</i>Hoy
          <em>
            {done}/{total}
          </em>
        </h2>
        <Segments done={done} total={total} />
        <div className="at-task-list">
          {rows.length === 0 && (
            <div className="at-task">
              <span>Nada para hoy</span>
            </div>
          )}
          {rows.map((t) => (
            <div key={t.id} className="at-task">
              {t.taskId && onToggleTask ? (
                <button
                  type="button"
                  className={`at-check${t.done ? ' done' : ''}`}
                  role="checkbox"
                  aria-checked={t.done}
                  aria-label={`Marcar ${p.item(t.title)}`}
                  onClick={() => onToggleTask(t.taskId!, !t.done)}
                />
              ) : t.time ? null : (
                <span className={`at-check${t.done ? ' done' : ''}`} />
              )}
              {t.time && <time>{t.time}</time>}
              <span className={t.done ? 'at-done' : undefined}>{p.item(t.title)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="at-panel" aria-label="Rendimiento del portátil">
        <h2 className="at-label">
          <i>02</i>Portátil
        </h2>
        {avisos.map((a) => (
          <button key={a.id} type="button" className={`at-aviso ${a.tipo}`} onClick={() => onAviso?.(a)} title={a.terminal ? 'Abrir la app de terminales' : 'Abrir la oficina en ese piso'}>
            <b aria-hidden="true">{a.tipo === 'ayuda' ? '!' : a.tipo === 'error' ? '×' : '✓'}</b>
            <span>{p.name(a.texto)}</span>
          </button>
        ))}
        {filasSistema(sistema).map((f) => (
          <div key={f.id} className={`at-sis ${f.nivel}`}>
            <div className="at-row">
              <span>{f.nombre}</span>
              <b title={f.valor}>
                {f.valor}
                {f.nivel !== 'ok' && <span className="at-sr"> ({f.nivel === 'mal' ? 'muy mal' : 'atención'})</span>}
              </b>
            </div>
            {f.pct !== null && (
              <div className="at-bar" aria-hidden="true">
                <i style={{ width: `${f.pct}%` }} />
              </div>
            )}
          </div>
        ))}
      </section>

      {core && (
        <section className="at-panel" aria-label="Estado del núcleo">
          <h2 className="at-label">
            <i>03</i>Núcleo
          </h2>
          <div className="at-row">
            <span>Estado</span>
            <b>{core.state}</b>
          </div>
          <div className="at-row">
            <span>Motor</span>
            <b className="at-row-corta" title={core.engine}>{core.engine}</b>
          </div>
          <div className="at-row">
            <span>Voz</span>
            <b>{core.voice}</b>
          </div>
          <div className="at-row">
            <span>Rendimiento</span>
            <b>
              <FpsText sink={core.fpsSink} />
            </b>
          </div>
        </section>
      )}

      <nav className="at-dock" aria-label="Acciones">
        {settings}
        <button type="button" className="at-dock-btn" title="Terminales" onClick={onTerminals}>
          <img src="/icons/terminales.svg" alt="" />
          <span>Terminal</span>
        </button>
        <button type="button" className="at-dock-btn" title="Oficina de subagentes" onClick={() => onOffice?.()}>
          <img src="/icons/oficina.svg" alt="" />
          <span>Oficina</span>
        </button>
        <button type="button" className="at-dock-btn" title="Ocultar Atlas en la bandeja" onClick={onQuit}>
          <Power aria-hidden="true" />
          <span>Ocultar</span>
        </button>
      </nav>
    </aside>
  );
}
