// businessOS · paneles del boceto C: negocios y «Requiere tu atención» a la izquierda, consola a la derecha
// (el núcleo resume todas las oficinas; una oficina, lo suyo; siempre del negocio marcado, y sus agentes) y la barra inferior (CRM, Oficinas, Dashboard). Todo con datos de la API.
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { BusinessAgente, BusinessAviso, BusinessNegocio, BusinessOficina, BusinessResumen, MetricaSerie } from '@shared/business';
import type { WorkerStatus } from '@shared/oficina';
import { Reparto } from './Adornos';
import { VistaCanal } from './Canal';
import { Cifra } from './Cifra';
import { Grafico } from './Grafico';
import { Pestanas } from './Pestanas';
import { tonoEstado } from './escena';
import { TODOS, acumulada, canalDe, datosMetrica, delNegocio, formatoMetrica, haceCuanto, infoMetrica, iniciales, informesPorSemana, resumenGeneral, variacion, type CasillaId } from './logicaPaneles';

const eur = (v: number) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0, useGrouping: true }).format(v);
const entero = (v: number) => String(Math.round(v));

/** Panel con la piel de Atlas y el trazo que dibuja su borde al llegar. `orden` escalona la entrada. */
export function Panel({ orden, className = '', etiqueta, children }: { orden: number; className?: string; etiqueta: ReactNode; children: ReactNode }) {
  return (
    <section className={`at-panel bos-panel ${className}`} style={{ '--i': orden } as CSSProperties}>
      <svg className="bos-trazo" aria-hidden="true" preserveAspectRatio="none">
        <rect x="0.5" y="0.5" width="100%" height="100%" pathLength={1} />
      </svg>
      <div className="at-label">{etiqueta}</div>
      {children}
    </section>
  );
}

// ───────── Negocios ─────────
/** La cifra de cada negocio: sus ingresos del mes o, si no los tiene apuntados, sus visualizaciones. */
function cifraNegocio(ingresos: MetricaSerie | null, vistas: MetricaSerie | null): { valor: number | null; unidad: string; texto: string } {
  if (ingresos && ingresos.total !== null) return { valor: ingresos.total, unidad: '€', texto: 'Ingresos del mes' };
  if (vistas && vistas.total !== null) return { valor: vistas.total, unidad: 'vistas', texto: 'Visualizaciones' };
  return { valor: null, unidad: '', texto: 'Sin datos apuntados' };
}

export function PanelNegocios({ resumen, negocio, onNegocio, reinicio }: { resumen: BusinessResumen | null; negocio: string; onNegocio: (id: string) => void; reinicio: number }) {
  const negocios = resumen?.negocios ?? [];
  const activos = negocios.filter((n) => n.estado === 'activo').length;
  const todos = cifraNegocio(datosMetrica(resumen, TODOS, 'ingresos'), datosMetrica(resumen, TODOS, 'visualizaciones'));
  return (
    <Panel
      orden={0}
      className="bos-negs"
      etiqueta={
        <>
          Negocios <em>{resumen ? `${activos} ${activos === 1 ? 'activo' : 'activos'}` : '—'}</em>
        </>
      }
    >
      <div className="bos-neg-lista" role="radiogroup" aria-label="Negocio">
        <button type="button" role="radio" aria-checked={negocio === TODOS} className="bos-neg" data-todos="" onClick={() => onNegocio(TODOS)}>
          <span className="bos-neg-dot" aria-hidden="true" />
          <span className="bos-neg-tx">
            <b>Todos los negocios</b>
            <span>{todos.texto}</span>
          </span>
          <span className="bos-neg-v">
            {todos.valor === null ? '—' : <Cifra valor={todos.valor} formato={eur} reinicio={reinicio} retraso={500} />} <small>{todos.unidad}</small>
          </span>
        </button>
        <i className="bos-neg-sep" aria-hidden="true" />
        {negocios.map((n, k) => {
          const wip = n.estado === 'en-construccion';
          const x = cifraNegocio(n.metricas.ingresos, n.metricas.visualizaciones);
          // La parte del total y la subida solo tienen sentido con la misma unidad que «Todos».
          const peso = todos.valor && x.valor !== null && x.unidad === todos.unidad ? Math.max(0, Math.min(1, x.valor / todos.valor)) : 0;
          const dif = !wip && x.unidad === '€' ? variacion(n.metricas.ingresos.periodo, n.metricas.ingresos.anterior.total) : null;
          return (
            <button key={n.id} type="button" role="radio" aria-checked={negocio === n.id} className="bos-neg" data-wip={wip ? '' : undefined} onClick={() => onNegocio(n.id)}>
              <span className="bos-neg-dot" aria-hidden="true" />
              <span className="bos-neg-tx">
                <b>{n.nombre}</b>
                <span>{wip ? 'Todavía sin datos' : peso > 0 ? `${x.texto} · ${Math.round(peso * 100)} %` : x.texto}</span>
              </span>
              {wip ? (
                <span className="bos-chip" data-tono="warn">
                  En construcción
                </span>
              ) : (
                <span className="bos-neg-v">
                  {x.valor === null ? '—' : <Cifra valor={x.valor} formato={eur} reinicio={reinicio} retraso={580 + k * 80} />} <small>{x.unidad}</small>
                  {dif !== null && (
                    <small className="bos-neg-d" data-tono={dif >= 0 ? 'ok' : 'bad'}>
                      {dif >= 0 ? '▲' : '▼'} {Math.abs(dif)} %
                    </small>
                  )}
                </span>
              )}
              {!wip && (
                <span className="bos-neg-barra" aria-hidden="true">
                  <i style={{ '--p': peso } as CSSProperties} />
                </span>
              )}
            </button>
          );
        })}
        {resumen && !negocios.length && <p className="bos-vacio">Aún no hay negocios en el Dashboard</p>}
      </div>
    </Panel>
  );
}

// ───────── Requiere tu atención ─────────
function IconoAviso({ tipo }: { tipo: BusinessAviso['tipo'] }) {
  return tipo === 'aprobacion' ? (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M12 4l9 16H3z" strokeLinejoin="round" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 3h7l4 4v14H7z" />
      <path d="M14 3v4h4M10 12h5M10 16h5" />
    </svg>
  );
}

export function PanelAtencion({
  avisos,
  oficinas,
  negocio,
  onAviso,
}: {
  avisos: BusinessAviso[];
  oficinas: BusinessOficina[];
  negocio: string;
  onAviso: (a: BusinessAviso, desde: DOMRect) => void;
}) {
  const lista = delNegocio(avisos, negocio);
  const piso = (id: string) => oficinas.find((o) => o.id === id)?.nombre ?? id;
  return (
    <Panel
      orden={1}
      className="bos-atn"
      etiqueta={
        <>
          Requiere tu atención <em data-hay={lista.length ? '' : undefined}>{lista.length ? `${lista.length} ${lista.length === 1 ? 'pendiente' : 'pendientes'}` : 'al día'}</em>
        </>
      }
    >
      {lista.length ? (
        <ul className="bos-atn-lista">
          {lista.slice(0, 6).map((a, k) => (
            <li key={a.id} className="bos-atn-item" data-tipo={a.tipo} style={{ '--k': k } as CSSProperties}>
              <span className="bos-atn-ic">
                <IconoAviso tipo={a.tipo} />
              </span>
              <span className="bos-atn-tx">
                <b>{a.tipo === 'aprobacion' ? a.texto : `Informe listo: ${a.texto}`}</b>
                <span>
                  {piso(a.piso)} · {haceCuanto(a.at)}
                </span>
              </span>
              <button type="button" className="bos-atn-go" onClick={(e) => onAviso(a, e.currentTarget.getBoundingClientRect())}>
                {a.tipo === 'aprobacion' ? 'Revisar' : 'Leer'}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="bos-aldia">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z" />
            <path d="M8.5 12.2l2.4 2.4 4.6-4.8" />
          </svg>
          <span>
            <b>Todo al día</b>
            Nada espera tu decisión
          </span>
        </div>
      )}
    </Panel>
  );
}

// ───────── Consola derecha ─────────
/** Texto que se desplaza despacio si no cabe (la tarea en curso de un agente). */
function Desliza({ texto }: { texto: string }) {
  const caja = useRef<HTMLSpanElement>(null);
  const [d, setD] = useState(0);
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el) return;
    const medir = () => setD(Math.max(0, (el.firstElementChild as HTMLElement).scrollWidth - el.clientWidth));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [texto]);
  return (
    <span className="bos-desliza" ref={caja} data-largo={d > 4 ? '' : undefined} style={{ '--d': `${-d}px`, '--s': `${Math.max(6, d / 14)}s` } as CSSProperties} title={texto}>
      <span>{texto}</span>
    </span>
  );
}

const ESTADO: Record<WorkerStatus, string> = {
  trabajando: 'Trabajando',
  esperando: 'Esperando',
  ayuda: 'Necesita ayuda',
  error: 'Con error',
  terminado: 'Terminado',
  descansando: 'Libre',
};

function Agente({ a, k }: { a: BusinessAgente; k: number }) {
  const tono = tonoEstado(a.estado);
  return (
    <li className="bos-ag" data-tono={tono} style={{ '--k': k } as CSSProperties}>
      <span className="bos-ag-av" aria-hidden="true">
        {iniciales(a.nombre)}
      </span>
      <span className="bos-ag-tx">
        <b>{a.nombre}</b>
        {a.tarea ? <Desliza texto={a.tarea} /> : <span className="bos-ag-puesto">{a.puesto || 'Sin tarea asignada'}</span>}
      </span>
      <span className="bos-estado" data-tono={tono}>
        <i aria-hidden="true" />
        {tono === 'ok' && (
          <span className="bos-eq" aria-hidden="true">
            {[0, 1, 2, 3].map((n) => (
              <u key={n} style={{ '--n': n } as CSSProperties} />
            ))}
          </span>
        )}
        {ESTADO[a.estado]}
      </span>
    </li>
  );
}

export type PestanaOficina = 'curso' | 'informes';

export interface ConsolaProps {
  resumen: BusinessResumen | null;
  oficinas: BusinessOficina[];
  negocio: string;
  oficina: BusinessOficina | null;
  casilla: CasillaId;
  onCasilla: (c: CasillaId) => void;
  pestana: PestanaOficina;
  onPestana: (p: PestanaOficina) => void;
  reinicio: number;
}

/** Informes de las últimas semanas en columnas. */
function Semanas({ desde, valores }: { desde: string[]; valores: number[] }) {
  const mx = Math.max(1, ...valores);
  return (
    <div className="bos-semanas">
      {desde.map((d, k) => (
        <div key={d} className="bos-semana" style={{ '--k': k, '--h': (valores[k] ?? 0) / mx } as CSSProperties} data-actual={k === desde.length - 1 ? '' : undefined}>
          <b>{valores[k]}</b>
          <i />
          <span>{k === desde.length - 1 ? 'Esta' : new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '')}</span>
        </div>
      ))}
    </div>
  );
}

/** Núcleo: lo principal de todas las oficinas para el negocio marcado, y la evolución de la casilla elegida. */
function ResumenNucleo({ resumen, oficinas, negocio, casilla, onCasilla, reinicio }: ConsolaProps) {
  const casillas = resumenGeneral(resumen, oficinas, negocio);
  const elegida = casillas.find((c) => c.id === casilla) ?? casillas[0]!;
  return (
    <>
      <div className="bos-casillas" role="radiogroup" aria-label="Dato del que ver la evolución">
        {casillas.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={c.id === elegida.id} className="bos-casilla" onClick={() => onCasilla(c.id)}>
            <span>{c.nombre}</span>
            <b>
              {c.total === null ? '—' : <Cifra valor={c.total} formato={(v) => formatoMetrica(v, c.id)} reinicio={reinicio} retraso={450} />}
              {c.total !== null && (c.unidad === '€' || c.unidad === 'h') && <small> {c.unidad}</small>}
            </b>
            <em>{c.total === null ? 'sin datos' : c.nota}</em>
          </button>
        ))}
      </div>
      {elegida.id === 'informes' ? <InformesNucleo oficinas={oficinas} negocio={negocio} /> : <Evolucion resumen={resumen} negocio={negocio} metrica={elegida.id} reinicio={reinicio} />}
    </>
  );
}

function InformesNucleo({ oficinas, negocio }: { oficinas: BusinessOficina[]; negocio: string }) {
  const porOficina = oficinas.map((o) => informesPorSemana(o, negocio));
  const desde = oficinas[0]?.informes.map((s) => s.desde) ?? [];
  return (
    <>
      <p className="bos-evo">
        <b>Informes</b> por semana
      </p>
      <Semanas desde={desde} valores={desde.map((_, k) => porOficina.reduce((s, xs) => s + (xs[k] ?? 0), 0))} />
    </>
  );
}

function Evolucion({ resumen, negocio, metrica, reinicio }: { resumen: BusinessResumen | null; negocio: string; metrica: Exclude<CasillaId, 'informes'>; reinicio: number }) {
  const info = infoMetrica(metrica);
  const d = datosMetrica(resumen, negocio, metrica);
  const neg = resumen?.negocios.find((n) => n.id === negocio);
  const vacio = !d || (d.serie.every((v) => !v) && d.anterior.serie.every((v) => !v));
  const delta = d && !vacio ? variacion(d.periodo, d.anterior.total) : null;
  if (vacio)
    return (
      <div className="bos-graf-vacio">
        <b>{neg?.estado === 'en-construccion' ? 'En construcción' : resumen && !resumen.disponible ? 'Sin datos' : `Sin datos de ${info.nombre.toLowerCase()}`}</b>
        {resumen?.aviso ?? (d?.total == null ? 'Todavía no hay nada apuntado en el Dashboard' : 'Nada en los últimos 30 días')}
      </div>
    );
  return (
    <>
      <p className="bos-evo">
        <b>{info.nombre}</b> {metrica === 'ingresos' ? 'este mes' : info.acumulada ? 'en 30 días, acumulado' : 'en 30 días'}
        {delta !== null && (
          <span className="bos-delta" data-tono={delta >= 0 ? 'ok' : 'bad'}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d={delta >= 0 ? 'M5 1.5L9 8H1z' : 'M5 8.5L1 2h8z'} />
            </svg>
            {Math.abs(delta)} %
          </span>
        )}
      </p>
      <Grafico
        serie={info.acumulada ? acumulada(d.serie) : d.serie}
        anterior={info.acumulada ? acumulada(d.anterior.serie) : d.anterior.serie}
        dias={resumen?.dias ?? []}
        metrica={metrica}
        reinicio={reinicio}
      />
      <div className="bos-leyenda" aria-hidden="true">
        <span>
          <i data-k="a" /> {negocio === TODOS ? 'Todos los negocios' : (neg?.nombre ?? '')}
        </span>
        <span>
          <i data-k="b" /> Periodo anterior
        </span>
      </div>
    </>
  );
}

/** La oficina marcada no trabaja con el negocio marcado. */
function NadaDeEsteNegocio({ negocio, oficina }: { negocio: BusinessNegocio | undefined; oficina: BusinessOficina }) {
  return (
    <div className="bos-graf-vacio">
      <b>{negocio?.estado === 'en-construccion' ? 'En construcción' : 'Sin datos'}</b>
      {oficina.nombre} todavía no tiene nada de {negocio?.nombre ?? 'este negocio'}
    </div>
  );
}

function VistaOficina({ oficina, negocio, pestana, onPestana, reinicio }: ConsolaProps & { oficina: BusinessOficina }) {
  const inv = delNegocio(oficina.investigaciones, negocio);
  const media = inv.length ? Math.round(inv.reduce((s, x) => s + x.porcentaje, 0) / inv.length) : 0;
  const semanas = informesPorSemana(oficina, negocio);
  const tot = semanas.reduce((a, b) => a + b, 0);
  return (
    <>
      <Pestanas
        opciones={[
          ['curso', 'Investigaciones en curso'],
          ['informes', 'Informes entregados'],
        ]}
        valor={pestana}
        onCambio={onPestana}
        etiqueta="Datos de la oficina"
      />
      {pestana === 'curso' ? (
        <>
          <div className="bos-kpi">
            <span className="bos-kpi-big">
              <Cifra valor={media} formato={entero} reinicio={reinicio} />
              <small>% medio</small>
            </span>
            <span className="bos-kpi-per">{inv.length === 1 ? '1 en curso' : `${inv.length} en curso`}</span>
          </div>
          {inv.length ? (
            <ul className="bos-barras">
              {inv.map((x, k) => (
                <li key={`${x.tareaId}-${k}`} style={{ '--k': k, '--p': x.porcentaje / 100 } as CSSProperties}>
                  <span className="bos-barra-t">
                    <span>{x.titulo}</span>
                    <b>{x.porcentaje} %</b>
                  </span>
                  <span className="bos-barra-tr">
                    <i />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="bos-graf-vacio">
              <b>Sin investigaciones</b>
              Ninguna en curso {negocio === TODOS ? 'ahora mismo' : 'para este negocio'}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="bos-kpi">
            <span className="bos-kpi-big">
              <Cifra valor={tot} formato={entero} reinicio={reinicio} />
              <small>{tot === 1 ? 'informe' : 'informes'}</small>
            </span>
            <span className="bos-kpi-per">últimas {semanas.length} semanas</span>
          </div>
          <Semanas desde={oficina.informes.map((x) => x.desde)} valores={semanas} />
        </>
      )}
    </>
  );
}

export function Consola(p: ConsolaProps) {
  const { resumen, oficinas, negocio, oficina } = p;
  const neg = resumen?.negocios.find((n) => n.id === negocio);
  const canal = oficina?.canales ? canalDe(oficina, negocio) : null;
  const pisos = (oficina ? [oficina] : oficinas).map((o) => ({ o, agentes: delNegocio(o.agentes, negocio) })).filter((x) => x.agentes.length);
  const todos = pisos.flatMap((x) => x.agentes);
  const trabajando = todos.filter((a) => a.estado === 'trabajando').length;
  return (
    <aside className="bos-consola" aria-label="Consola">
      <i className="bos-consola-luz" aria-hidden="true" />
      <section className="bos-sec bos-sec-met" style={{ '--i': 2 } as CSSProperties}>
        <div className="at-label">
          {oficina?.canales ? 'Redes' : oficina ? 'Oficina' : 'Resumen'} <i>· {oficina ? 'en directo' : 'todas las oficinas'}</i>
          {resumen?.demo && !oficina && <em className="bos-demo">Datos de ejemplo</em>}
        </div>
        <div className="bos-ctx" key={`${negocio}|${oficina?.id ?? ''}`}>
          <b>{negocio === TODOS ? 'Todos los negocios' : (neg?.nombre ?? negocio)}</b>
          {oficina && (
            <>
              <span aria-hidden="true">/</span>
              <b>{oficina.nombre}</b>
            </>
          )}
          {neg?.estado === 'en-construccion' && (
            <span className="bos-chip" data-tono="warn">
              En construcción
            </span>
          )}
        </div>
        {canal ? (
          <VistaCanal canal={canal} negocio={negocio} negocios={resumen?.negocios ?? []} reinicio={p.reinicio} />
        ) : oficina?.canales ? (
          <NadaDeEsteNegocio negocio={neg} oficina={oficina} />
        ) : oficina ? (
          <VistaOficina {...p} oficina={oficina} />
        ) : (
          <ResumenNucleo {...p} />
        )}
      </section>
      <section className="bos-sec bos-sec-ag" style={{ '--i': 3 } as CSSProperties}>
        <div className="at-label">
          Agentes{' '}
          <em>
            {todos.length} · <span data-on={trabajando ? '' : undefined}>{trabajando} trabajando</span>
          </em>
        </div>
        <Reparto tonos={todos.map((a) => tonoEstado(a.estado))} />
        <div className="bos-ag-scroll">
          {pisos.map(({ o, agentes }) => (
            <div key={o.id} className="bos-piso">
              <div className="bos-piso-t">
                Piso {o.numero} · <b>{o.nombre}</b>
                {o.demo && <span className="bos-chip">Demostración</span>}
              </div>
              <ul className="bos-ag-lista">
                {agentes.map((a, k) => (
                  <Agente key={a.id} a={a} k={k} />
                ))}
              </ul>
            </div>
          ))}
          {!pisos.length && <p className="bos-vacio">Ningún agente trabaja para este negocio</p>}
        </div>
      </section>
    </aside>
  );
}

// ───────── Barra inferior ─────────
export type Ventana = 'oficinas' | 'dashboard';

export function Dock({ onAbrir, agentes }: { onAbrir: (v: Ventana, desde: DOMRect) => void; agentes: number }) {
  return (
    <nav className="bos-dock" aria-label="Accesos">
      <button type="button" className="bos-dk" aria-disabled="true" data-off="" style={{ '--i': 0 } as CSSProperties} title="Próximamente">
        <span className="bos-dk-ic">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <circle cx="9" cy="8" r="3.2" />
            <path d="M3.5 19c.8-3.2 3-5 5.5-5s4.7 1.8 5.5 5M16 5.5a3 3 0 010 5.5M17.5 14c1.6.7 2.6 2.4 3 5" />
          </svg>
        </span>
        <i className="bos-dk-n" aria-hidden="true">
          01
        </i>
        <span className="bos-dk-tx">
          <b>CRM</b>
          <span>Clientes</span>
        </span>
        <span className="bos-chip" data-tono="warn">
          Próximamente
        </span>
      </button>
      <button type="button" className="bos-dk" style={{ '--i': 1 } as CSSProperties} onClick={(e) => onAbrir('oficinas', e.currentTarget.getBoundingClientRect())}>
        <span className="bos-dk-ic">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 20V8l8-4 8 4v12" />
            <path d="M9 20v-5h6v5M8 10h2M14 10h2" />
          </svg>
        </span>
        <i className="bos-dk-n" aria-hidden="true">
          02
        </i>
        <span className="bos-dk-tx">
          <b>Oficinas</b>
          <span>{agentes} agentes en directo</span>
        </span>
        <span className="bos-dk-ar" aria-hidden="true">
          ›
        </span>
      </button>
      <button type="button" className="bos-dk" style={{ '--i': 2 } as CSSProperties} onClick={(e) => onAbrir('dashboard', e.currentTarget.getBoundingClientRect())}>
        <span className="bos-dk-ic">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 19h16M7 15l4-4 3 3 5-6" />
            <path d="M15 8h4v4" />
          </svg>
        </span>
        <i className="bos-dk-n" aria-hidden="true">
          03
        </i>
        <span className="bos-dk-tx">
          <b>Dashboard</b>
          <span>En detalle</span>
        </span>
        <span className="bos-dk-ar" aria-hidden="true">
          ›
        </span>
      </button>
    </nav>
  );
}
