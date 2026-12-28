// Barra lateral: proyectos (filtra por carpeta), filtros por estado y proveedor, las redes de terminales
// y avisos discretos de las terminales que piden algo.

import { AlertTriangle, CircleAlert, FolderOpen, Network, ShieldQuestion } from 'lucide-react';
import type { RedTerminales } from '@shared/redes';
import { PROVIDERS, type ProviderId, type TerminalResumen, type TerminalStatus } from '@shared/terminales';
import { agruparProyectos, alternar, avisosDe, ESTADOS_FILTRO, TEXTO_ESTADO, type Filtros } from './interfaz';

interface Props {
  sesiones: TerminalResumen[];
  filtros: Filtros;
  onFiltros: (f: Filtros) => void;
  onAbrir: (id: string) => void;
  redes: readonly RedTerminales[];
  /** Red que se está viendo (solo en el modo Equipo). */
  redActiva: string | null;
  onRed: (id: string) => void;
}

const ICONO_AVISO = { permiso: ShieldQuestion, error: CircleAlert, aviso: AlertTriangle } as const;

export function BarraLateral({ sesiones, filtros, onFiltros, onAbrir, redes, redActiva, onRed }: Props) {
  const proyectos = agruparProyectos(sesiones);
  const avisos = avisosDe(sesiones);
  const cuenta = (e: TerminalStatus) => sesiones.filter((s) => s.estado === e).length;
  const cuentaProv = (p: ProviderId) => sesiones.filter((s) => s.proveedor === p).length;
  const hayFiltros = filtros.proyecto !== null || filtros.estados.length > 0 || filtros.proveedores.length > 0;

  return (
    <aside className="tm-side" aria-label="Proyectos y filtros">
      <section className="tm-side-sec">
        <h2>Proyectos</h2>
        <ul className="tm-side-list">
          <li>
            <button type="button" className={filtros.proyecto === null ? 'is-on' : ''} onClick={() => onFiltros({ ...filtros, proyecto: null })}>
              <FolderOpen size={14} aria-hidden /> <span>Todos</span> <em>{sesiones.length}</em>
            </button>
          </li>
          {proyectos.map((p) => (
            <li key={p.ruta}>
              <button type="button" title={p.ruta} className={filtros.proyecto === p.ruta ? 'is-on' : ''} onClick={() => onFiltros({ ...filtros, proyecto: p.ruta })}>
                <FolderOpen size={14} aria-hidden /> <span>{p.nombre}</span> <em>{p.vivas}/{p.total}</em>
              </button>
            </li>
          ))}
        </ul>
        {proyectos.length === 0 && <p className="tm-side-empty">Aún no hay terminales.</p>}
      </section>

      <section className="tm-side-sec">
        <h2>Estado</h2>
        <div className="tm-filters" role="group" aria-label="Filtrar por estado">
          {ESTADOS_FILTRO.map((e) => (
            <button key={e} type="button" aria-pressed={filtros.estados.includes(e)} className={`tm-filter is-${e}`} onClick={() => onFiltros({ ...filtros, estados: alternar(filtros.estados, e) })}>
              <span className={`tm-dot is-${e}`} aria-hidden /> {TEXTO_ESTADO[e]} <em>{cuenta(e)}</em>
            </button>
          ))}
        </div>
        <h2>Proveedor</h2>
        <div className="tm-filters" role="group" aria-label="Filtrar por proveedor">
          {PROVIDERS.map((p) => (
            <button key={p.id} type="button" aria-pressed={filtros.proveedores.includes(p.id)} className="tm-filter" onClick={() => onFiltros({ ...filtros, proveedores: alternar(filtros.proveedores, p.id) })}>
              <span className={`tm-prov-dot is-${p.id}`} aria-hidden /> {p.nombre} <em>{cuentaProv(p.id)}</em>
            </button>
          ))}
        </div>
        {hayFiltros && (
          <button type="button" className="tm-link" onClick={() => onFiltros({ proyecto: null, estados: [], proveedores: [] })}>
            Quitar filtros
          </button>
        )}
      </section>

      <section className="tm-side-sec">
        <h2>Redes</h2>
        {redes.length === 0 ? (
          <p className="tm-side-empty">Ninguna todavía. Créala en el modo Equipo.</p>
        ) : (
          <ul className="tm-side-list">
            {redes.map((r) => (
              <li key={r.id}>
                <button type="button" className={redActiva === r.id ? 'is-on' : ''} aria-current={redActiva === r.id ? 'true' : undefined} onClick={() => onRed(r.id)}>
                  <Network size={13} aria-hidden />
                  <span>{r.nombre}</span>
                  <em title="Huecos ocupados">{r.nodos.filter((n) => n.sesionId).length}/{r.nodos.length}</em>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="tm-side-sec tm-side-alerts" aria-live="polite">
        <h2>Avisos {avisos.length > 0 && <em className="tm-badge">{avisos.length}</em>}</h2>
        {avisos.length === 0 ? (
          <p className="tm-side-empty">Nada pendiente.</p>
        ) : (
          <ul className="tm-side-list">
            {avisos.map((a) => {
              const Icono = ICONO_AVISO[a.tipo];
              return (
                <li key={`${a.sesion.id}-${a.tipo}`}>
                  <button type="button" className={`tm-alert is-${a.tipo}`} onClick={() => onAbrir(a.sesion.id)}>
                    <Icono size={14} aria-hidden />
                    <span>
                      <strong>{a.sesion.nombre}</strong>
                      <small>{a.texto}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}
