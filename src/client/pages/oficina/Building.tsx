// Edificio en 2,5D: una planta por piso, apiladas. Los pisos en obras salen apagados con su letrero;
// el piso con trabajo en marcha tiene las ventanas encendidas. Pulsar un piso lo elige.

import type { KeyboardEvent } from 'react';
import type { FloorMode } from '@shared/oficina';
import { iso, poly } from './plano';

const UB = 20;
const ANCHO = 5;
const FONDO = 4;
const ALTO = 1.3;
const FORJADO = 0.2;
const PASO = ALTO + FORJADO;

type P3 = [x: number, y: number, z: number];
const pts = (...c: P3[]) => poly(...c.map(([x, y, z]) => iso(x, y, z, UB)));

export interface BuildingFloor {
  id: string;
  numero: number;
  nombre: string;
  enObras: boolean;
  /** Modo de la sesión del piso (null en obras). */
  mode: FloorMode | null;
  /** Hay una tarea grande en marcha: todas las ventanas encendidas. */
  ocupado: boolean;
}

export interface BuildingProps {
  floors: BuildingFloor[];
  seleccionado: number;
  onSelect: (numero: number) => void;
}

function Bloque({ x, y, z, w, d, h, clase }: { x: number; y: number; z: number; w: number; d: number; h: number; clase: string }) {
  return (
    <g className={clase}>
      <polygon className="ofb-este" points={pts([x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h])} />
      <polygon className="ofb-sur" points={pts([x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h])} />
      <polygon className="ofb-tapa" points={pts([x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h])} />
    </g>
  );
}

/** ¿Está encendida esta ventana? Apagado: ninguna; ligero: unas pocas (siempre las mismas); con tarea: casi todas. */
function encendida(f: BuildingFloor, i: number): boolean {
  if (f.enObras) return false;
  if (f.ocupado) return (i * 7 + f.numero) % 9 !== 0;
  return (i * 5 + f.numero * 3) % 4 === 0;
}

function Planta({ f, sel, onSelect }: { f: BuildingFloor; sel: boolean; onSelect: (n: number) => void }) {
  const z = (f.numero - 1) * PASO;
  const zv0 = z + FORJADO + 0.3;
  const zv1 = z + FORJADO + ALTO - 0.22;
  const teclas = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(f.numero);
    }
  };
  const rotulo = iso(ANCHO, 0, z + FORJADO + ALTO / 2, UB);
  const estado = f.enObras ? 'en obras' : f.ocupado ? 'trabajando' : f.mode === 'completo' ? 'encendido' : 'en reposo';
  return (
    <g
      className={`ofb-piso${f.enObras ? ' obras' : ''}${f.ocupado ? ' ocupado' : ''}${sel ? ' sel' : ''}`}
      role="button"
      tabIndex={0}
      aria-pressed={sel}
      aria-label={`Piso ${f.numero}: ${f.nombre}, ${estado}`}
      onClick={() => onSelect(f.numero)}
      onKeyDown={teclas}
    >
      <Bloque x={-0.14} y={-0.14} z={z} w={ANCHO + 0.28} d={FONDO + 0.28} h={FORJADO} clase="ofb-forjado" />
      <Bloque x={0} y={0} z={z + FORJADO} w={ANCHO} d={FONDO} h={ALTO} clase="ofb-cuerpo" />
      {Array.from({ length: ANCHO }, (_, i) => (
        <polygon key={`s${i}`} className={`ofb-ventana${encendida(f, i) ? ' on' : ''}`} points={pts([i + 0.18, FONDO, zv0], [i + 0.82, FONDO, zv0], [i + 0.82, FONDO, zv1], [i + 0.18, FONDO, zv1])} />
      ))}
      {Array.from({ length: FONDO }, (_, j) => (
        <polygon key={`e${j}`} className={`ofb-ventana${encendida(f, ANCHO + j) ? ' on' : ''}`} points={pts([ANCHO, j + 0.18, zv0], [ANCHO, j + 0.82, zv0], [ANCHO, j + 0.82, zv1], [ANCHO, j + 0.18, zv1])} />
      ))}
      {f.enObras && (
        <g>
          <polygon points={pts([0.3, FONDO, z + FORJADO + 0.3], [ANCHO - 0.3, FONDO, z + FORJADO + 0.3], [ANCHO - 0.3, FONDO, z + FORJADO + 0.5], [0.3, FONDO, z + FORJADO + 0.5])} fill="url(#ofb-rayas)" className="ofb-cinta" />
          <text className="ofb-obras" transform={`matrix(0.894 0.447 0 1 ${iso(0.9, FONDO, z + FORJADO + 0.64, UB).x.toFixed(1)} ${iso(0.9, FONDO, z + FORJADO + 0.64, UB).y.toFixed(1)})`}>
            EN OBRAS
          </text>
        </g>
      )}
      <line className="ofb-guia" x1={rotulo.x + 4} y1={rotulo.y} x2={rotulo.x + 16} y2={rotulo.y} />
      <text className="ofb-num" x={rotulo.x + 20} y={rotulo.y - 1}>
        {`P${f.numero}`}
      </text>
      <text className="ofb-nombre" x={rotulo.x + 20} y={rotulo.y + 10}>
        {f.enObras ? 'en obras' : f.nombre}
      </text>
    </g>
  );
}

export function Building({ floors, seleccionado, onSelect }: BuildingProps) {
  const ordenados = [...floors].sort((a, b) => a.numero - b.numero);
  const techo = ordenados.length * PASO;
  const antena = [iso(1, 1, techo + 0.2, UB), iso(1, 1, techo + 2.1, UB)] as const;
  const suelo = iso(ANCHO / 2, FONDO / 2, 0, UB);
  return (
    <svg className="of-edificio" viewBox="-120 -180 316 296" role="group" aria-label="Edificio de la oficina: elige un piso">
      <defs>
        <radialGradient id="ofb-resplandor">
          <stop offset="0" stopColor="#38bdf8" stopOpacity="0.28" />
          <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
        </radialGradient>
        <pattern id="ofb-rayas" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="7" height="7" fill="#1c1917" />
          <rect width="3.5" height="7" fill="#f59e0b" />
        </pattern>
      </defs>
      <ellipse cx={suelo.x} cy={suelo.y + 8} rx="132" ry="62" fill="url(#ofb-resplandor)" />
      <polygon className="ofb-solar" points={pts([-0.9, -0.9, 0], [ANCHO + 0.9, -0.9, 0], [ANCHO + 0.9, FONDO + 0.9, 0], [-0.9, FONDO + 0.9, 0])} />
      {ordenados.map((f) => (
        <Planta key={f.id} f={f} sel={f.numero === seleccionado} onSelect={onSelect} />
      ))}
      <g className="ofb-azotea">
        <Bloque x={-0.14} y={-0.14} z={techo} w={ANCHO + 0.28} d={FONDO + 0.28} h={0.2} clase="ofb-forjado" />
        <Bloque x={2.6} y={0.7} z={techo + 0.2} w={1.4} d={1} h={0.5} clase="ofb-cuerpo" />
        <Bloque x={0.8} y={2.3} z={techo + 0.2} w={0.9} d={0.9} h={0.34} clase="ofb-cuerpo" />
        <line className="ofb-antena" x1={antena[0].x} y1={antena[0].y} x2={antena[1].x} y2={antena[1].y} />
        <circle className="ofb-baliza" cx={antena[1].x} cy={antena[1].y} r="2.4" />
      </g>
    </svg>
  );
}
