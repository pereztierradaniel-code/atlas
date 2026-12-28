import { greeting } from './format';
import { useClock } from './useClock';

const pad = (n: number) => String(n).padStart(2, '0');

/** 1336 -> «1.336» (es-ES no agrupa los números de 4 cifras). */
export const fmtNum = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Barra superior de 64 px: marca a la izquierda, título al centro y saludo, fecha y reloj a la derecha. Lleva su propio reloj para no repintar el resto cada segundo. */
export function TopBar({ name, online, notes, links, sinNotas = false }: { name: string; online: boolean; notes: number | null; links: number | null; sinNotas?: boolean }) {
  const now = useClock();
  return (
    <header className="at-top">
      <div className="at-brand">
        <svg className="at-logo" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M16 2l12 7v14l-12 7-12-7V9z" />
          <path d="M16 10l6 9H10z" strokeWidth="1" />
          <circle cx="16" cy="10" r="1.8" fill="currentColor" />
          <circle cx="22" cy="19" r="1.8" fill="currentColor" />
          <circle cx="10" cy="19" r="1.8" fill="currentColor" />
        </svg>
        <b>ATLAS</b>
        <span className={`at-live${online ? '' : ' off'}`}>
          <i aria-hidden="true" />
          {online ? 'En línea' : 'Sin conexión'}
        </span>
      </div>
      <div className="at-title">
        <b>Segundo cerebro</b>
        <span>
          {sinNotas ? 'Notas no disponibles' : notes === null || links === null ? 'Contando notas…' : `${fmtNum(notes)} notas · ${fmtNum(links)} enlaces`}
        </span>
      </div>
      <div className="at-when">
        <div>
          <b>
            {greeting(now.getHours())}, {name}
          </b>
          <span>{now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </div>
        <time dateTime={now.toISOString()}>
          {pad(now.getHours())}:{pad(now.getMinutes())}
          <small>:{pad(now.getSeconds())}</small>
        </time>
      </div>
    </header>
  );
}
