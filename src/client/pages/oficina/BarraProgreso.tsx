// Barra gruesa de abajo, desde la izquierda del todo: piso, proyecto, tarea y hora. Se rellena con el progreso.

import type { OfficeFloorState } from '@shared/oficina';
import { useClock } from '../atlas/useClock';
import { datosBarra } from './interfaz';

export function BarraProgreso({ piso }: { piso: OfficeFloorState }) {
  const b = datosBarra(piso, useClock());
  return (
    <footer className={`of-barra${b.ayuda ? ' ayuda' : ''}`}>
      <div className="of-barra-relleno" style={{ width: `${b.progreso}%` }} aria-hidden="true" />
      <div
        className="of-barra-texto"
        role="progressbar"
        aria-label={`Progreso de la tarea del ${b.piso}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={b.progreso}
        aria-valuetext={`${b.progreso} %, ${b.fase}`}
      >
        <strong>{b.piso}</strong>
        <span>{b.proyecto}</span>
        <span className="of-barra-fase">{b.fase}</span>
        <span className="of-barra-pct">{b.progreso} %</span>
        <time>{b.hora}</time>
      </div>
    </footer>
  );
}
