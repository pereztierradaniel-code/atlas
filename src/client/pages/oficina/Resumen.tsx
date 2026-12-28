// Tarjeta que sale al pulsar una personita: quién es, qué hace y cuánto lleva. Sale del estado que ya
// manda el servidor, así que no gasta tokens.

import { useEffect, useRef, useState } from 'react';
import type { OfficeWorker } from '@shared/oficina';
import { duracion, nombreSala } from './gestos';
import { detallesAgente, lineasHistorial, rutaNota, type HistorialAgente } from './interfaz';
import { COLOR_ESTADO, Persona, TEXTO_ESTADO } from './Persona';

/** Hora actual, refrescada cada segundo (para el «lleva…»). */
function useAhora(): number {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setAhora(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return ahora;
}

const MAX_ACCIONES = 6;

/** «Detalles del agente» y «Historial completo» (este se pide al servidor solo si se abre). */
function DetallesAgente({ worker }: { worker: OfficeWorker }) {
  const filas = detallesAgente(worker);
  const [historial, setHistorial] = useState<HistorialAgente | null>(null);
  const [estado, setEstado] = useState<'cerrado' | 'cargando' | 'listo' | 'error'>('cerrado');

  // Al cambiar de personita se olvida el historial anterior.
  useEffect(() => {
    setHistorial(null);
    setEstado('cerrado');
  }, [worker.id, worker.agenteId]);

  if (!filas.length && !worker.resultado && !worker.agenteId) return null;

  const cargar = async () => {
    if (!worker.agenteId || estado === 'cargando') return;
    setEstado('cargando');
    try {
      const r = await fetch(`/api/oficina/agentes/${encodeURIComponent(worker.agenteId)}`);
      if (!r.ok) throw new Error(String(r.status));
      setHistorial((await r.json()) as HistorialAgente);
      setEstado('listo');
    } catch {
      setEstado('error');
    }
  };

  const nota = historial?.tarea?.nota;
  const resultado = historial?.agente?.resultado ?? worker.resultado;
  const lineas = historial ? lineasHistorial(historial) : [];

  return (
    <section className="of-resumen-detalles" aria-label="Detalles del agente">
      <h3>Detalles del agente</h3>
      {filas.length > 0 && (
        <dl>
          {filas.map(([k, v]) => (
            <Fila key={k} k={k} v={v} />
          ))}
        </dl>
      )}
      {resultado && (
        <details className="of-resumen-resultado">
          <summary>Resultado</summary>
          <p>{resultado}</p>
          {nota && (
            <a href={rutaNota(nota)} target="_blank" rel="noreferrer">
              Abrir la nota
            </a>
          )}
        </details>
      )}
      {worker.agenteId && (
        <details
          className="of-resumen-historial"
          onToggle={(e) => {
            if ((e.currentTarget as HTMLDetailsElement).open && estado === 'cerrado') void cargar();
          }}
        >
          <summary>Historial completo</summary>
          {estado === 'cargando' && <p className="of-resumen-vacio">Cargando…</p>}
          {estado === 'error' && (
            <p className="of-resumen-aviso" role="alert">
              No se ha podido cargar el historial.{' '}
              <button type="button" className="of-resumen-reintentar" onClick={() => void cargar()}>
                Reintentar
              </button>
            </p>
          )}
          {estado === 'listo' &&
            (lineas.length ? (
              <ol className="of-resumen-lineas">
                {lineas.map((l, i) => (
                  <li key={`${i}-${l.hora}`}>
                    <time>{l.hora}</time> {l.texto}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="of-resumen-vacio">Sin eventos todavía.</p>
            ))}
        </details>
      )}
    </section>
  );
}

function Fila({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}

export function Resumen({ worker, ayuda = 'Necesita tu respuesta en el chat.', onCerrar }: { worker: OfficeWorker; /** Dónde se le contesta. */ ayuda?: string; onCerrar: () => void }) {
  const ahora = useAhora();
  const caja = useRef<HTMLElement>(null);
  const desde = Date.parse(worker.desde);
  const acciones = worker.acciones.slice(-MAX_ACCIONES).reverse();

  // Al abrirse (o al cambiar de persona) el foco va a la tarjeta, para cerrarla con Escape o leerla con lector de pantalla.
  useEffect(() => {
    caja.current?.focus();
  }, [worker.id]);

  return (
    <aside
      ref={caja}
      className="of-resumen"
      role="dialog"
      aria-label={`Resumen de ${worker.puesto}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCerrar();
      }}
    >
      <header>
        <svg className="of-resumen-cara" viewBox="-13 -50 26 32" aria-hidden="true">
          <Persona look={worker.aspecto} pose="pie" gesto="quieto" />
        </svg>
        <div>
          <strong>{worker.puesto}</strong>
          <span className="of-resumen-estado">
            <i style={{ background: COLOR_ESTADO[worker.estado] }} />
            {TEXTO_ESTADO[worker.estado]} · {nombreSala(worker.sala)}
          </span>
        </div>
        <button type="button" className="of-resumen-cerrar" aria-label="Cerrar resumen" onClick={onCerrar}>
          ×
        </button>
      </header>

      {worker.alerta && <p className="of-resumen-aviso">Espera tu permiso: mira la tarjeta en el chat.</p>}
      {!worker.alerta && worker.estado === 'ayuda' && <p className="of-resumen-aviso">{ayuda}</p>}

      <dl>
        {worker.paso && (
          <>
            <dt>Paso</dt>
            <dd>{worker.paso}</dd>
          </>
        )}
        <dt>Ahora</dt>
        <dd>{worker.actividad || 'Sin tarea'}</dd>
        <dt>Lleva</dt>
        <dd className="of-resumen-tiempo">{Number.isFinite(desde) ? duracion(ahora - desde) : '—'}</dd>
      </dl>

      <h3>Últimas acciones</h3>
      {acciones.length ? (
        <ol>
          {acciones.map((a, i) => (
            <li key={`${acciones.length - i}-${a}`}>{a}</li>
          ))}
        </ol>
      ) : (
        <p className="of-resumen-vacio">Todavía no ha hecho nada en esta tarea.</p>
      )}
      <DetallesAgente worker={worker} />
      <footer>Resumen en vivo · no gasta tokens</footer>
    </aside>
  );
}
