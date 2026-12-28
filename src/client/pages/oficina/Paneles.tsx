// Paneles que se abren al pulsar una sala: centro de control (todos los trabajadores por piso) y archivador
// (informes anteriores con su página y su nota).

import { ExternalLink, FileText, Globe, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { OfficeReport, OfficeState } from '@shared/oficina';
import { nombreSala } from './gestos';
import { centroDeControl, ESTADOS, rutaPiso } from './interfaz';
import { COLOR_ESTADO, TEXTO_ESTADO } from './Persona';

function Panel({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: ReactNode }) {
  const caja = useRef<HTMLElement>(null);
  useEffect(() => {
    caja.current?.focus();
  }, [titulo]);
  return (
    <aside
      ref={caja}
      className="of-panel"
      role="dialog"
      aria-label={titulo}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCerrar();
      }}
    >
      <header>
        <strong>{titulo}</strong>
        <button type="button" className="of-panel-cerrar" onClick={onCerrar} aria-label="Cerrar">
          <X size="1em" />
        </button>
      </header>
      <div className="of-panel-cuerpo">{children}</div>
    </aside>
  );
}

export function CentroControl({ state, onElegir, onCerrar }: { state: OfficeState; onElegir: (numero: number, id: string) => void; onCerrar: () => void }) {
  const todas = centroDeControl(state);
  const filas = todas.filter((f) => !f.enObras);
  const obras = todas.filter((f) => f.enObras).map((f) => f.numero).sort((a, b) => a - b);
  return (
    <Panel titulo="Centro de control" onCerrar={onCerrar}>
      {filas.map((f) => (
        <section key={f.id} className="of-control-piso">
          <h3>
            Piso {f.numero} · {f.enObras ? 'en obras' : f.nombre}
            {!f.enObras && (
              <span className="of-control-cuenta">
                {ESTADOS.filter((e) => f.cuenta[e] > 0).map((e) => (
                  <span key={e} title={TEXTO_ESTADO[e]}>
                    <i style={{ background: COLOR_ESTADO[e] }} />
                    {f.cuenta[e]}
                  </span>
                ))}
              </span>
            )}
          </h3>
          {f.trabajadores.length === 0 ? (
            <p className="of-panel-vacio">{f.enObras ? 'Todavía no hay nadie.' : 'Sin trabajadores.'}</p>
          ) : (
            <ul>
              {f.trabajadores.map((w) => (
                <li key={w.id}>
                  <button type="button" onClick={() => onElegir(f.numero, w.id)}>
                    <i style={{ background: COLOR_ESTADO[w.estado] }} aria-hidden="true" />
                    <span className="of-control-nombre">
                      {w.puesto}
                      <small>
                        {TEXTO_ESTADO[w.estado]} · {nombreSala(w.sala)}
                      </small>
                    </span>
                    <span className="of-control-act">{w.actividad}</span>
                    {w.progreso !== null && (
                      <span className="of-control-pct" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={w.progreso} aria-label={`Avance de ${w.puesto}`} title="Avance estimado (agentes terminados y pasos dados)">
                        <span className="of-control-pct-barra" style={{ width: `${w.progreso}%` }} aria-hidden="true" />
                        <b>{w.progreso} %</b>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {obras.length > 0 && (
        <p className="of-panel-vacio">
          {obras.length === 1 ? `Piso ${obras[0]}` : `Pisos ${obras.join(', ')}`}: en obras, todavía sin nadie.
        </p>
      )}
    </Panel>
  );
}

/** Informes de ejemplo para la vista previa sin servidor. */
const INFORMES_EJEMPLO: OfficeReport[] = [
  { id: 'e2', fecha: '2026-11-10', ambito: 'Ocio en Lugo', ganadora: 'Escape room itinerante', web: 'https://claude.ai/artifact/ejemplo', nota: null },
  { id: 'e1', fecha: '2026-10-28', ambito: 'Servicios para mayores', ganadora: null, web: null, nota: null },
];

/** Solo se abren páginas privadas de claude.ai (lo mismo que acepta el servidor). */
const esWeb = (u: string | null): u is string => !!u && /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+$/.test(u);
/** Webs locales: solo la ruta de la oficina que las sirve con CSP. */
const esDocumento = (u: string | null | undefined): u is string => !!u && /^\/api\/oficina\/[\w%.-]+\/informes\/html\/[\w%.-]+$/.test(u);

const fechaCorta = (f: string) => {
  const [a, m, d] = f.split('-');
  return `${d}/${m}/${a}`;
};

export function Archivo({ floorId, ejemplo, onCerrar }: { floorId: string; ejemplo: boolean; onCerrar: () => void }) {
  const [informes, setInformes] = useState<OfficeReport[] | null>(ejemplo ? INFORMES_EJEMPLO : null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (ejemplo) {
      setInformes(INFORMES_EJEMPLO);
      return;
    }
    const ctrl = new AbortController();
    setInformes(null);
    setError(null);
    fetch(rutaPiso(floorId, 'informes'), { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Error ${r.status}`);
        return (await r.json()) as { informes: OfficeReport[] };
      })
      .then((j) => setInformes(j.informes))
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setError(e.message || 'No se pudo leer el archivador');
      });
    return () => ctrl.abort();
  }, [floorId, ejemplo]);

  return (
    <Panel titulo="Archivador" onCerrar={onCerrar}>
      {error && (
        <p className="of-panel-vacio" role="alert">
          {error}
        </p>
      )}
      {!error && !informes && <p className="of-panel-vacio">Abriendo cajones…</p>}
      {informes && informes.length === 0 && <p className="of-panel-vacio">Todavía no hay informes. Cuando termine una búsqueda, el coordinador dejará aquí el suyo.</p>}
      {informes && informes.length > 0 && (
        <ul className="of-archivo">
          {informes.map((i) => (
            <li key={i.id}>
              <div>
                <time dateTime={i.fecha}>{fechaCorta(i.fecha)}</time>
                <strong>{i.ambito}</strong>
                <span className="of-archivo-ganadora">{i.ganadora ? `Idea ganadora: ${i.ganadora}` : 'Sin idea ganadora apuntada'}</span>
              </div>
              <span className="of-archivo-botones">
                {esWeb(i.web) && (
                  <a href={i.web} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size="1em" /> Web
                  </a>
                )}
                {esDocumento(i.documento) && (
                  <a href={i.documento} target="_blank" rel="noopener noreferrer">
                    <Globe size="1em" /> Documento
                  </a>
                )}
                {i.nota && (
                  <a href={`/cerebro?nota=${encodeURIComponent(i.nota)}`} target="_blank" rel="noopener noreferrer">
                    <FileText size="1em" /> Nota
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
