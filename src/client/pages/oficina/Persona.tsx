// Personita vectorial de la oficina. Se dibuja con el origen en los pies (0,0) y mide unos 46 px de pie.
// Cada trabajador tiene un aspecto fijo (WorkerLook): pelo, ropa y accesorio.
// Los gestos (teclear, leer, fumar, andar…) los decide `gestos.ts` y los mueve la hoja de estilos.

import { memo, type CSSProperties } from 'react';
import type { OfficeWorker, WorkerLook, WorkerStatus } from '@shared/oficina';
import type { Gesto } from './gestos';

export const COLOR_ESTADO: Record<WorkerStatus, string> = {
  descansando: '#94a3b8',
  trabajando: '#38bdf8',
  esperando: '#fbbf24',
  ayuda: '#f87171',
  terminado: '#5eead4',
  error: '#ef4444',
};

export const TEXTO_ESTADO: Record<WorkerStatus, string> = {
  descansando: 'Descansando',
  trabajando: 'Trabajando',
  esperando: 'Esperando turno',
  ayuda: 'Necesita ayuda',
  terminado: 'Terminado',
  error: 'Error',
};

const TINTA = '#0b1220';
const SOMBRA = 'rgba(4, 10, 24, 0.28)';
const BRILLO = 'rgba(255, 255, 255, 0.3)';
/** Tamaño de la personita respecto al dibujo base (46 px de pie): así no sobresale de los muros de cristal. */
export const ESCALA = 0.9;
/** Lo que baja el cuerpo al sentarse. */
const BAJA_SENTADO = 8;

/** Casquete de pelo sobre la cabeza (centro 0,-38; radio 7,6), con flequillo. */
const CASQUETE = 'M -7.9 -37.6 A 7.9 7.9 0 0 1 7.9 -37.6 Q 4.2 -42.6 0 -41.4 Q -4.2 -42.6 -7.9 -37.6 Z';

function PeloDetras({ look }: { look: WorkerLook }) {
  switch (look.pelo) {
    case 'largo':
      return <path d="M -8.7 -39 A 8.7 8.7 0 0 1 8.7 -39 L 9 -28.5 Q 6.4 -26.6 4.6 -28.4 L -4.6 -28.4 Q -6.4 -26.6 -9 -28.5 Z" fill={look.colorPelo} />;
    case 'coleta':
      return (
        <g fill={look.colorPelo}>
          <ellipse cx="9" cy="-33.6" rx="2.7" ry="5.8" transform="rotate(-16 9 -33.6)" />
          <circle cx="7.6" cy="-39" r="1.5" fill="#38bdf8" />
        </g>
      );
    case 'mono':
      return <circle cx="0" cy="-46.8" r="3.5" fill={look.colorPelo} />;
    default:
      return null;
  }
}

function PeloDelante({ look }: { look: WorkerLook }) {
  switch (look.pelo) {
    case 'calvo':
      return <path d="M -3.6 -43.4 Q -1 -45 1.6 -44.4" fill="none" stroke={BRILLO} strokeWidth="1" strokeLinecap="round" />;
    case 'rizado':
      return (
        <g fill={look.colorPelo}>
          <path d={CASQUETE} />
          {[
            [-7, -39.4],
            [-5.4, -43.2],
            [-2, -45.4],
            [2, -45.4],
            [5.4, -43.2],
            [7, -39.4],
            [0, -42.6],
          ].map(([cx, cy]) => (
            <circle key={`${cx},${cy}`} cx={cx} cy={cy} r="3.2" />
          ))}
        </g>
      );
    default:
      return <path d={CASQUETE} fill={look.colorPelo} />;
  }
}

function Ropa({ look }: { look: WorkerLook }) {
  const larga = look.ropa === 'bata';
  return (
    <g>
      {look.ropa === 'sudadera' && <ellipse cx="0" cy="-31" rx="7.4" ry="3.6" fill={look.colorRopa} stroke={SOMBRA} strokeWidth="0.8" />}
      <rect x="-7.5" y="-31" width="15" height={larga ? 25 : 19} rx="4.5" fill={look.colorRopa} />
      {/* Sombra lateral para dar volumen */}
      <path d={`M 2.5 -31 h 0.5 a 4.5 4.5 0 0 1 4.5 4.5 v ${larga ? 16 : 10} a 4.5 4.5 0 0 1 -4.5 4.5 h -0.5 Z`} fill={SOMBRA} />
      {look.ropa === 'camisa' && (
        <g>
          <path d="M -3.4 -31 L 0 -27.4 L 3.4 -31 Z" fill={BRILLO} />
          <path d="M 0 -27 V -13" stroke={SOMBRA} strokeWidth="0.8" />
        </g>
      )}
      {look.ropa === 'jersey' && (
        <g>
          <path d="M -3.2 -31 Q 0 -27.6 3.2 -31" fill="none" stroke={BRILLO} strokeWidth="1.3" />
          <rect x="-7.5" y="-15.4" width="15" height="3.4" rx="1.7" fill={SOMBRA} />
        </g>
      )}
      {look.ropa === 'chaqueta' && (
        <g>
          <path d="M -3.2 -31 L 3.2 -31 L 0 -21.5 Z" fill="#e9eef2" />
          <path d="M -3.2 -31 L 0 -21.5 M 3.2 -31 L 0 -21.5 M 0 -21.5 V -12.4" stroke={SOMBRA} strokeWidth="0.9" fill="none" />
        </g>
      )}
      {look.ropa === 'sudadera' && (
        <g>
          <rect x="-4.2" y="-19.4" width="8.4" height="5" rx="2" fill={SOMBRA} />
          <path d="M -1.6 -30 V -25.4 M 1.6 -30 V -25.4" stroke={BRILLO} strokeWidth="0.8" strokeLinecap="round" />
        </g>
      )}
      {larga && (
        <g>
          <path d="M 0 -30 V -6.4" stroke="rgba(11, 18, 32, 0.35)" strokeWidth="0.8" />
          <rect x="1.8" y="-18.6" width="3.8" height="3.4" rx="0.6" fill="none" stroke="rgba(11, 18, 32, 0.35)" strokeWidth="0.7" />
          <path d="M -3 -31 L 0 -27.6 L 3 -31" fill="none" stroke="rgba(11, 18, 32, 0.35)" strokeWidth="0.8" />
        </g>
      )}
    </g>
  );
}

function Accesorio({ look }: { look: WorkerLook }) {
  switch (look.accesorio) {
    case 'gafas':
      return (
        <g fill="rgba(186, 230, 253, 0.28)" stroke={TINTA} strokeWidth="0.8">
          <circle cx="-2.9" cy="-37.6" r="2.3" />
          <circle cx="2.9" cy="-37.6" r="2.3" />
          <path d="M -0.6 -37.6 H 0.6" fill="none" />
        </g>
      );
    case 'auriculares':
      return (
        <g>
          <path d="M -8.3 -38 A 8.3 8.3 0 0 1 8.3 -38" fill="none" stroke="#1e293b" strokeWidth="1.7" />
          <rect x="-10" y="-40.4" width="3.2" height="5.4" rx="1.4" fill="#38bdf8" />
          <rect x="6.8" y="-40.4" width="3.2" height="5.4" rx="1.4" fill="#38bdf8" />
        </g>
      );
    case 'corbata':
      return <path d="M 0 -30.6 L 1.7 -28.6 L 1.1 -21.4 L 0 -19.6 L -1.1 -21.4 L -1.7 -28.6 Z" fill="#c2412d" />;
    case 'pajarita':
      return (
        <g fill="#c2412d">
          <path d="M 0 -29.4 L -4 -31.6 V -27.2 Z" />
          <path d="M 0 -29.4 L 4 -31.6 V -27.2 Z" />
          <circle cx="0" cy="-29.4" r="1" fill="#7f1d1d" />
        </g>
      );
    case 'gorra':
      return (
        <g>
          <path d="M -8.1 -39.6 A 8.1 8.1 0 0 1 8.1 -39.6 Z" fill="#f59e0b" />
          <ellipse cx="3.6" cy="-39.6" rx="7.2" ry="1.9" fill="#b45309" />
        </g>
      );
    default:
      return null;
  }
}

export interface PersonaProps {
  look: WorkerLook;
  pose: 'pie' | 'sentado';
  /** Lo que hace con los brazos (teclear, leer, fumar…). */
  gesto?: Gesto;
  /** Está dando pasos. */
  andando?: boolean;
  /** Segundos de desfase de sus animaciones, para que no vayan todos a la vez. */
  desfase?: number;
}

type Brazo = 'colgando' | 'teclea' | 'lee' | 'arriba' | 'dobla';

/** Trazo del brazo derecho desde el hombro (0,0) y dónde queda la mano. El izquierdo es su espejo. */
const BRAZOS: Record<Brazo, { d: [cx: number, cy: number, x: number, y: number]; mano: [x: number, y: number] }> = {
  colgando: { d: [3.4, 4, 2.4, 10.6], mano: [2.4, 12.2] },
  teclea: { d: [3, 5.4, -1.8, 8.4], mano: [-2.8, 8.6] },
  lee: { d: [2.6, 5, -2.2, 6.6], mano: [-3, 6.4] },
  arriba: { d: [4.6, 1.6, 5.4, -4.4], mano: [5.6, -6] },
  dobla: { d: [3.2, 4.6, -0.6, 7.4], mano: [-1.4, 7.6] },
};

function brazoDe(gesto: Gesto, lado: -1 | 1): Brazo {
  if (gesto === 'teclea' || gesto === 'lee') return gesto;
  if (lado === 1 && gesto === 'habla') return 'arriba';
  if (lado === 1 && gesto === 'lleva') return 'dobla';
  return 'colgando';
}

/** Clase que anima el brazo (el giro es alrededor del hombro, que es el origen del grupo). */
function animacionBrazo(gesto: Gesto, lado: -1 | 1, andando: boolean): string | undefined {
  if (gesto === 'teclea') return lado === -1 ? 'of-tecla-a' : 'of-tecla-b';
  if (lado === 1 && gesto === 'habla') return 'of-gesticula';
  if (lado === 1 && gesto === 'fuma') return 'of-calada';
  if (lado === 1 && gesto === 'lleva') return undefined;
  if (andando) return lado === -1 ? 'of-bal-a' : 'of-bal-b';
  return undefined;
}

function BrazoSvg({ lado, look, gesto, andando }: { lado: -1 | 1; look: WorkerLook; gesto: Gesto; andando: boolean }) {
  const { d, mano } = BRAZOS[brazoDe(gesto, lado)];
  return (
    <g transform={`translate(${lado * 7.2} -27.6)`}>
      <g className={animacionBrazo(gesto, lado, andando)}>
        <path className="of-brazo" d={`M 0 0 Q ${lado * d[0]} ${d[1]} ${lado * d[2]} ${d[3]}`} fill="none" stroke={look.colorRopa} strokeWidth="4.2" strokeLinecap="round" />
        {lado === 1 && gesto === 'fuma' && (
          <g>
            <path d="M 3.2 11.8 L 6.4 10.2" stroke="#f1f5f9" strokeWidth="1.2" strokeLinecap="round" />
            <circle cx="6.7" cy="10" r="0.9" fill="#fb923c" />
          </g>
        )}
        <circle cx={lado * mano[0]} cy={mano[1]} r="2.1" fill={look.piel} />
      </g>
    </g>
  );
}

/** Cuerpo de la personita (sin etiqueta). */
export const Persona = memo(function Persona({ look, pose, gesto = 'reposo', andando = false, desfase = 0 }: PersonaProps) {
  const sentado = pose === 'sentado';
  const estilo = { '--of-d': `${-desfase}s` } as CSSProperties;
  return (
    <g className={`of-persona of-${pose} of-g-${gesto}${andando ? ' of-andando' : ''}`} transform={`scale(${ESCALA})`} style={estilo}>
      <ellipse cx="0" cy="0.5" rx="9.5" ry="3.6" fill="rgba(2, 6, 18, 0.45)" />
      {sentado ? (
        <g fill="#3b4a68">
          <rect x="-5.4" y="-7" width="4.4" height="7.4" rx="2" />
          <rect x="1" y="-7" width="4.4" height="7.4" rx="2" />
        </g>
      ) : (
        <g>
          <g className="of-pierna-a">
            <rect x="-5.4" y="-14" width="4.4" height="14" rx="2" fill="#3b4a68" />
            <ellipse cx="-3.4" cy="-0.4" rx="3" ry="1.6" fill={TINTA} />
          </g>
          <g className="of-pierna-b">
            <rect x="1" y="-14" width="4.4" height="14" rx="2" fill="#33405c" />
            <ellipse cx="3.4" cy="-0.4" rx="3" ry="1.6" fill={TINTA} />
          </g>
        </g>
      )}
      {/* Al sentarse el cuerpo baja; la hoja de estilos lo hace con suavidad. */}
      <g className="of-asiento" transform={sentado ? `translate(0 ${BAJA_SENTADO})` : undefined}>
        <g className="of-cuerpo">
          <PeloDetras look={look} />
          <Ropa look={look} />
          <rect x="-2.1" y="-33.4" width="4.2" height="3.6" fill={look.piel} />
          <rect x="-2.1" y="-33.4" width="4.2" height="2" fill={SOMBRA} />
          <circle cx="0" cy="-38" r="7.6" fill={look.piel} />
          <PeloDelante look={look} />
          <circle cx="-2.9" cy="-37.6" r="0.95" fill={TINTA} />
          <circle cx="2.9" cy="-37.6" r="0.95" fill={TINTA} />
          <path d="M -1.8 -34.5 Q 0 -33.3 1.8 -34.5" fill="none" stroke={TINTA} strokeOpacity="0.55" strokeWidth="0.7" strokeLinecap="round" />
          {/* Corbata y pajarita van sobre la ropa; gafas, gorra y auriculares, sobre la cabeza */}
          <Accesorio look={look} />
          {gesto === 'lee' && (
            <g className="of-papel">
              <rect x="-4.6" y="-27.6" width="9.2" height="7.4" rx="0.8" fill="#f1f5f9" stroke="rgba(11, 18, 32, 0.4)" strokeWidth="0.5" />
              <path d="M -3 -25.6 H 3 M -3 -23.9 H 3 M -3 -22.2 H 1" stroke="rgba(11, 18, 32, 0.45)" strokeWidth="0.6" />
            </g>
          )}
          {gesto === 'lleva' && (
            <g className="of-carpeta">
              <rect x="0.4" y="-27.6" width="8" height="10" rx="1" fill="#fbbf24" stroke="#b45309" strokeWidth="0.6" />
              <rect x="1.8" y="-25.8" width="5.2" height="2.4" rx="0.5" fill="#fef3c7" />
            </g>
          )}
          <BrazoSvg lado={-1} look={look} gesto={gesto} andando={andando} />
          <BrazoSvg lado={1} look={look} gesto={gesto} andando={andando} />
          {gesto === 'fuma' && (
            <g className="of-fumada">
              <g className="of-humo-mano">
                <path className="of-humo" d="M 14.2 -19.6 q 2.4 -3 0 -6 q -2.4 -3 0 -6" fill="none" stroke="rgba(230, 240, 255, 0.5)" strokeWidth="1" strokeLinecap="round" />
              </g>
              <circle className="of-bocanada" cx="5.4" cy="-36.6" r="3" fill="rgba(230, 240, 255, 0.5)" />
            </g>
          )}
        </g>
      </g>
    </g>
  );
});

/** Ancho de la etiqueta según el texto (no se puede medir texto SVG sin navegador). */
export function anchoEtiqueta(texto: string): number {
  return Math.max(18, texto.length * 4.2 + 16);
}

/** Etiqueta con el puesto encima de la cabeza, el color del estado y el aviso («!» permiso, «?» necesita ayuda). */
export const Etiqueta = memo(function Etiqueta({ worker, pose }: { worker: OfficeWorker; pose: 'pie' | 'sentado' }) {
  const w = anchoEtiqueta(worker.nombre);
  const cy = (pose === 'sentado' ? -47 + BAJA_SENTADO : -47) * ESCALA - 12;
  const color = COLOR_ESTADO[worker.estado];
  const aviso = worker.alerta ? '!' : worker.estado === 'ayuda' ? '?' : worker.estado === 'error' ? '✕' : null;
  const insignia = worker.tipo === 'skill' || worker.skill ? '⚡' : worker.tipo === 'dinamico' ? '+' : null;
  return (
    <g className={`of-etiqueta of-estado-${worker.estado}`}>
      <title>{`${worker.puesto} · ${TEXTO_ESTADO[worker.estado]}${worker.actividad ? ` · ${worker.actividad}` : ''}`}</title>
      <path d={`M -2.6 ${cy + 5.6} L 0 ${cy + 9} L 2.6 ${cy + 5.6} Z`} fill="rgba(8, 16, 34, 0.92)" stroke={color} strokeWidth="0.7" />
      <rect x={-w / 2} y={cy - 6.2} width={w} height="12.4" rx="6.2" fill="rgba(8, 16, 34, 0.92)" stroke={color} strokeWidth="0.8" />
      <circle cx={-w / 2 + 6.6} cy={cy} r="2.2" fill={color} />
      <text x={-w / 2 + 11.6} y={cy + 2.6} fontSize="7.4" fill="#e6f0ff">
        {worker.nombre}
      </text>
      {insignia && (
        <g className={`of-insignia of-insignia-${worker.tipo === 'dinamico' ? 'dinamico' : 'skill'}`}>
          <title>{worker.skill ? `Skill: ${worker.skill}` : 'Agente creado para esta tarea'}</title>
          <circle cx={-w / 2 - 1.5} cy={cy - 5} r="4.6" fill="#0a1224" stroke={worker.tipo === 'dinamico' ? '#94a3b8' : '#a78bfa'} strokeWidth="0.9" />
          <text x={-w / 2 - 1.5} y={cy - 2.4} fontSize="7" fontWeight="700" textAnchor="middle" fill={worker.tipo === 'dinamico' ? '#cbd5e1' : '#c4b5fd'}>
            {insignia}
          </text>
        </g>
      )}
      {aviso && (
        <g className="of-aviso">
          <circle cx={w / 2 + 1.5} cy={cy - 5} r="5.6" fill={worker.alerta ? '#f59e0b' : '#ef4444'} stroke="#0a1224" strokeWidth="1" />
          <text x={w / 2 + 1.5} y={cy - 2.2} fontSize="8.4" fontWeight="700" textAnchor="middle" fill="#0a1224">
            {aviso}
          </text>
        </g>
      )}
    </g>
  );
});
