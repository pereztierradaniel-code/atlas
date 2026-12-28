// Tarjeta de una terminal en el modo independiente: nombre, estado, CLI y modelo, proyecto y su mini vista
// en vivo (las últimas líneas con texto). Al pulsarla se abre en el panel derecho.

import { GitBranch } from 'lucide-react';
import { botonPorId, type TerminalResumen } from '@shared/terminales';
import { nombreProyecto, TEXTO_ESTADO } from './interfaz';
import { Progreso, textoProgreso } from './Progreso';

interface Props {
  sesion: TerminalResumen;
  enPanel: boolean;
  seleccionada: boolean;
  onAbrir: () => void;
}

export function Tarjeta({ sesion: s, enPanel, seleccionada, onAbrir }: Props) {
  const boton = botonPorId(s.botonId);
  return (
    <button
      type="button"
      className={`tm-card is-${s.estado}${enPanel ? ' is-open' : ''}${seleccionada ? ' is-sel' : ''}`}
      onClick={onAbrir}
      aria-pressed={enPanel}
      aria-label={`${s.nombre}, ${TEXTO_ESTADO[s.estado]}, ${boton?.etiqueta ?? s.proveedor}${s.progreso ? `, ${textoProgreso(s)}` : ''}`}
      aria-describedby={`tm-vista-${s.id}`}
    >
      <span className="tm-card-top">
        <span className={`tm-dot is-${s.estado}`} aria-hidden />
        <strong className="tm-card-name">{s.nombre}</strong>
        <span className={`tm-chip is-${s.estado}`}>{TEXTO_ESTADO[s.estado]}</span>
      </span>
      <span className="tm-card-sub">
        <span className={`tm-prov is-${s.proveedor}`}>{boton?.etiqueta ?? s.proveedor}</span>
        <span className="tm-card-proj" title={s.carpeta}>{nombreProyecto(s.carpeta)}</span>
        {s.worktree && (
          <span className="tm-card-wt" title={`Worktree: ${s.worktree}`}>
            <GitBranch size={11} aria-hidden /> worktree
          </span>
        )}
      </span>
      <Progreso sesion={s} />
      <pre className="tm-card-view" id={`tm-vista-${s.id}`}>
        {s.vista.length ? s.vista.slice(-4).join('\n') : s.viva ? 'Arrancando…' : 'Sin salida reciente'}
      </pre>
    </button>
  );
}
