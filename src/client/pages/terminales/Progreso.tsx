// Avance de la lista de tareas de una terminal (leída por el servidor de la transcripción de Claude Code,
// sin gastar tokens): barra fina y «3/5 · 60 %». Si solo falta el commit, lo dice.

import { GitCommitHorizontal } from 'lucide-react';
import type { TerminalResumen } from '@shared/terminales';

interface Props {
  sesion: Pick<TerminalResumen, 'progreso' | 'soloFaltaCommit'>;
  /** compacto = solo el porcentaje (pestañas y cabecera del panel). */
  compacto?: boolean;
}

export function textoProgreso(s: Pick<TerminalResumen, 'progreso' | 'soloFaltaCommit'>): string | null {
  const p = s.progreso;
  if (!p) return null;
  return `${p.completadas} de ${p.total} tareas (${p.porcentaje} %)${p.actual ? `. Ahora: ${p.actual}` : ''}${s.soloFaltaCommit ? '. Solo falta el commit' : ''}`;
}

export function Progreso({ sesion: s, compacto = false }: Props) {
  const p = s.progreso;
  if (!p) return null;
  const titulo = textoProgreso(s) ?? undefined;
  if (compacto) {
    return (
      <span className={`tm-prog-mini${s.soloFaltaCommit ? ' is-commit' : ''}`} title={titulo}>
        {s.soloFaltaCommit && <GitCommitHorizontal size={12} aria-hidden />}
        {p.porcentaje} %
      </span>
    );
  }
  return (
    <span className={`tm-prog${s.soloFaltaCommit ? ' is-commit' : ''}`} title={titulo}>
      <span className="tm-prog-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.porcentaje} aria-label="Tareas completadas">
        <i style={{ width: `${p.porcentaje}%` }} />
      </span>
      <span className="tm-prog-txt">
        {p.completadas}/{p.total} · {p.porcentaje} %
        {s.soloFaltaCommit && <em><GitCommitHorizontal size={12} aria-hidden /> Falta el commit</em>}
      </span>
    </span>
  );
}
