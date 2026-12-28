// businessOS · barra derecha del Estudio de vídeo: visitas, seguidores y vídeos del negocio marcado, o de todos (este piso no entrega informes).
import { useState, type CSSProperties } from 'react';
import { NEGOCIO_CANAL, type BusinessNegocio } from '@shared/business';
import { Cifra } from './Cifra';
import { Pestanas } from './Pestanas';
import { TODOS, cuandoSale, diaCorto, type CanalVisto } from './logicaPaneles';

const entero = (v: number) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0, useGrouping: true }).format(v);
/** Lo que no se sabe es «—», nunca un cero. */
const oRaya = (v: number | null) => (v === null ? '—' : entero(v));
type Pestana = 'resumen' | 'videos' | 'proximos';

/** Cifra grande con su unidad y una aclaración. */
function Grande({ valor, unidad, nota, reinicio }: { valor: number | null; unidad: string; nota: string; reinicio: number }) {
  return (
    <div className="bos-kpi">
      <span className="bos-kpi-big">
        {valor === null ? '—' : <Cifra valor={valor} formato={entero} reinicio={reinicio} />}
        <small>{unidad}</small>
      </span>
      <span className="bos-kpi-per">{nota}</span>
    </div>
  );
}

/** Filas con barra, relativas a la mayor. */
function Barras({ filas }: { filas: { id: string; texto: string; valor: number | null }[] }) {
  const mx = Math.max(1, ...filas.map((f) => f.valor ?? 0));
  return (
    <ul className="bos-barras">
      {filas.map((f, k) => (
        <li key={f.id} style={{ '--k': k, '--p': (f.valor ?? 0) / mx } as CSSProperties}>
          <span className="bos-barra-t">
            <span title={f.texto}>{f.texto}</span>
            <b>{oRaya(f.valor)}</b>
          </span>
          <span className="bos-barra-tr">
            <i />
          </span>
        </li>
      ))}
    </ul>
  );
}

interface VistaCanalProps {
  canal: CanalVisto;
  negocio: string;
  negocios: BusinessNegocio[];
  reinicio: number;
}

function Resumen({ canal: c, negocio, reinicio }: VistaCanalProps) {
  const g = c.seguidoresGanados;
  const delCanal = negocio === NEGOCIO_CANAL.id;
  const nota = c.vistas !== null ? `en total, en ${negocio === TODOS ? 'todas las' : 'sus'} redes` : delCanal ? 'las redes tardan un día en darlas' : 'sin apuntar en el Dashboard';
  return (
    <>
      <Grande valor={c.vistas} unidad="visualizaciones" nota={nota} reinicio={reinicio} />
      <div className="bos-ficha bos-canal-ficha">
        <div>
          <span>Seguidores</span>
          <b>{oRaya(c.seguidores)}</b>
        </div>
        <div data-tono={g === null || g === 0 ? undefined : g > 0 ? 'ok' : 'bad'}>
          <span>{c.seguidores === null ? 'Ganados' : 'Ganados · 7 días'}</span>
          <b>{g === null ? '—' : `${g > 0 ? '+' : g < 0 ? '−' : ''}${entero(Math.abs(g))}`}</b>
        </div>
        <div>
          <span>Subidos · 7 días</span>
          <b>{oRaya(c.subidosSemana)}</b>
        </div>
      </div>
      <Barras filas={c.redes.map((r) => ({ id: r.red, texto: r.nombre, valor: r.vistas }))} />
      {c.seguidores === null && <p className="bos-canal-nota">Seguidores: apúntalos en el Dashboard{negocio === TODOS ? '' : delCanal ? ', en Vídeos → Estadísticas' : ', en la ficha del negocio'}; las redes no los dan solos.</p>}
    </>
  );
}

export function VistaCanal(p: VistaCanalProps) {
  const { canal: c, negocio, negocios, reinicio } = p;
  const [pestana, setPestana] = useState<Pestana>('resumen');
  const videos = c.contenido === 'videos';
  // Con varios negocios a la vez, cada línea dice de cuál es.
  const varios = (xs: { negocio: string }[]) => new Set(xs.map((x) => x.negocio)).size > 1;
  const quien = (id: string) => negocios.find((n) => n.id === id)?.nombre ?? id;
  return (
    <>
      <Pestanas<Pestana>
        opciones={[
          ['resumen', 'Resumen'],
          ['videos', videos ? 'Vídeos' : 'Publicado'],
          ['proximos', 'Próximos'],
        ]}
        valor={pestana}
        onCambio={setPestana}
        etiqueta="Datos del canal"
      />
      {pestana === 'resumen' && <Resumen {...p} />}
      {pestana === 'videos' && (
        <>
          <Grande valor={c.publicados} unidad={videos ? (c.publicados === 1 ? 'vídeo subido' : 'vídeos subidos') : c.publicados === 1 ? 'publicación' : 'publicaciones'} nota="visualizaciones de lo último" reinicio={reinicio} />
          {c.videos.length ? (
            <Barras filas={c.videos.map((v) => ({ id: `${v.negocio}:${v.id}`, texto: `${v.titulo} · ${varios(c.videos) ? quien(v.negocio) : diaCorto(v.fecha)}`, valor: v.vistas }))} />
          ) : (
            <div className="bos-graf-vacio">
              <b>{videos ? 'Sin vídeos' : 'Sin publicaciones'}</b>
              Todavía no hay nada publicado{negocio === TODOS || videos ? '' : ' en el Dashboard'}
            </div>
          )}
        </>
      )}
      {pestana === 'proximos' &&
        (c.proximos.length ? (
          <ul className="bos-canal-prox">
            {c.proximos.map((v, k) => (
              <li key={`${v.negocio}:${v.id}`} style={{ '--k': k } as CSSProperties}>
                <time dateTime={`${v.fecha}T${v.hora || '00:00'}`}>{cuandoSale(v.fecha, v.hora)}</time>
                <b title={v.titulo}>
                  {v.titulo}
                  {varios(c.proximos) && ` · ${quien(v.negocio)}`}
                </b>
                <span className="bos-estado" data-tono={v.estado === 'programado' ? 'ok' : 'warn'}>
                  <i aria-hidden="true" />
                  {v.estado === 'programado' ? 'Aprobado' : 'Por aprobar'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="bos-graf-vacio">
            <b>Nada previsto</b>
            No hay nada con fecha por delante
          </div>
        ))}
    </>
  );
}
