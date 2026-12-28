// Planta isométrica de un piso: salas acristaladas, mobiliario y personitas, todo SVG dibujado por código.
// Orden de dibujo: losa → cada sala de atrás hacia delante (suelo, muros del fondo, contenido, muros bajos) → etiquetas.
// Parte 4: las personitas andan (useMovimiento); cada fotograma se dibujan en la sala que pisan, o en el pasillo.

import { memo, useMemo, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { FloorActivity, RoomId } from '@shared/oficina';
import { ENTRADA, zonaDe } from './caminos';
import { gesto } from './gestos';
import { SALAS_PANEL } from './interfaz';
import { andando, opacidad, semilla, type Caminante } from './movimiento';
import { Etiqueta, Persona, TEXTO_ESTADO } from './Persona';
import { useMovimiento } from './useMovimiento';
import {
  FLOOR,
  MUEBLES,
  MURO_ALTO,
  MURO_BAJO,
  PANTALLAS,
  PASILLO,
  ROOMS,
  U,
  colocar,
  huella,
  iso,
  mesasExtra,
  mesasExtraNecesarias,
  ordenar,
  poly,
  sillas,
  sillasExtra,
  type Lado,
  type Mueble,
  type Pantalla,
  type Pt,
  type Rect,
  type Room,
} from './plano';

type P3 = [x: number, y: number, z?: number];
const pts = (...c: P3[]) => poly(...c.map(([x, y, z]) => iso(x, y, z ?? 0)));
const mover = (p: Pt) => `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`;
/** Texto tumbado en el suelo, leyéndose a lo largo del eje x. */
const enSuelo = (x: number, y: number) => {
  const p = iso(x, y);
  return `matrix(0.894 0.447 -0.894 0.447 ${p.x.toFixed(1)} ${p.y.toFixed(1)})`;
};

type Tono = 'mueble' | 'oscuro' | 'claro' | 'silla' | 'carton';
const TONOS: Record<Tono, [arriba: string, sur: string, este: string]> = {
  mueble: ['#1e3763', '#162b51', '#0f2040'],
  oscuro: ['#14243f', '#0d1a31', '#091428'],
  claro: ['#2c4d85', '#203c6c', '#182e56'],
  silla: ['#3a5088', '#2b3e6b', '#203055'],
  carton: ['#40506e', '#303e5a', '#252f47'],
};

/** Caja isométrica: se ven la tapa, la cara sur (abajo-izquierda) y la cara este (abajo-derecha). */
function Caja({ x, y, z = 0, w, d, h, tono = 'mueble' }: Rect & { z?: number; h: number; tono?: Tono }) {
  const [arriba, sur, este] = TONOS[tono];
  return (
    <g className="of-caja">
      <polygon points={pts([x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h])} fill={este} />
      <polygon points={pts([x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h])} fill={sur} />
      <polygon points={pts([x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h])} fill={arriba} />
    </g>
  );
}

/** Monitor visto por detrás (el trabajador se sienta al otro lado y se le ve la cara); la luz de la pantalla se escapa por los bordes. */
function Monitor({ x, y, z, w, alto = 0.5 }: { x: number; y: number; z: number; w: number; alto?: number }) {
  const luz = iso(x + w / 2, y - 0.1, z + 0.14 + alto / 2);
  const logo = iso(x + w / 2, y + 0.05, z + 0.14 + alto / 2);
  return (
    <g>
      <ellipse className="of-luz" cx={luz.x} cy={luz.y} rx={w * U * 0.75} ry={alto * U * 0.8} fill="url(#of-halo)" />
      <Caja x={x + w / 2 - 0.06} y={y} z={z} w={0.12} d={0.06} h={0.14} tono="oscuro" />
      <Caja x={x} y={y} z={z + 0.14} w={w} d={0.05} h={alto} tono="oscuro" />
      <polyline className="of-filo" points={pts([x, y + 0.05, z + 0.14], [x, y + 0.05, z + 0.14 + alto], [x + w, y + 0.05, z + 0.14 + alto], [x + w, y + 0.05, z + 0.14])} />
      <circle cx={logo.x} cy={logo.y} r="1.3" fill="#38bdf8" />
    </g>
  );
}

/** Mesa de trabajo: tablero sobre dos paneles, con monitores y un teclado iluminado delante de quien se sienta. */
function Mesa({ mu, monitores, asiento, alto = 0.5 }: { mu: Mueble; monitores: [desde: number, ancho: number][]; asiento: number; alto?: number }) {
  const { x, y, w, d, h } = mu;
  return (
    <g>
      <Caja x={x} y={y} w={0.08} d={d} h={h - 0.07} tono="oscuro" />
      <Caja x={x + w - 0.08} y={y} w={0.08} d={d} h={h - 0.07} tono="oscuro" />
      <Caja x={x} y={y} z={h - 0.07} w={w} d={d} h={0.07} tono="claro" />
      <polygon className="of-teclado" points={pts([x + asiento - 0.32, y + 0.14, h], [x + asiento + 0.32, y + 0.14, h], [x + asiento + 0.32, y + 0.38, h], [x + asiento - 0.32, y + 0.38, h])} />
      {monitores.map(([desde, ancho]) => (
        <Monitor key={desde} x={x + desde} y={y + 0.14} z={h} w={ancho} alto={alto} />
      ))}
    </g>
  );
}

function Planta({ mu }: { mu: Mueble }) {
  const c = iso(mu.x + mu.w / 2, mu.y + mu.d / 2, mu.h);
  return (
    <g>
      <Caja {...mu} tono="claro" />
      <ellipse cx={c.x - 4.2} cy={c.y - 6} rx="4.4" ry="8.4" fill="#178f7f" transform={`rotate(-26 ${c.x - 4.2} ${c.y - 6})`} />
      <ellipse cx={c.x + 4.2} cy={c.y - 6} rx="4.4" ry="8.4" fill="#1aa391" transform={`rotate(26 ${c.x + 4.2} ${c.y - 6})`} />
      <ellipse cx={c.x} cy={c.y - 10.5} rx="4" ry="9.4" fill="#2dd4bf" />
      <path d={`M ${c.x} ${c.y - 2} V ${c.y - 17}`} stroke="rgba(4, 47, 46, 0.5)" strokeWidth="0.7" />
    </g>
  );
}

const MuebleSvg = memo(function MuebleSvg({ mu }: { mu: Mueble }) {
  const { x, y, w, d, h } = mu;
  switch (mu.tipo) {
    case 'mesa':
      return <Mesa mu={mu} asiento={0.75} monitores={[[1.2, 0.85]]} />;
    case 'mesaJefe':
      return (
        <Mesa
          mu={mu}
          asiento={w / 2}
          monitores={[
            [0.12, 0.8],
            [w - 0.92, 0.8],
          ]}
        />
      );
    case 'puesto':
      return (
        <g>
          <Mesa
            mu={mu}
            asiento={w / 2}
            alto={0.66}
            monitores={[
              [0.1, 0.86],
              [w - 0.96, 0.86],
            ]}
          />
          <polyline className="of-filo" points={pts([x + 0.1, y + d, 0.06], [x + w - 0.1, y + d, 0.06])} />
        </g>
      );
    case 'silla':
      return (
        <g>
          <Caja x={x + 0.26} y={y + 0.26} w={0.08} d={0.08} h={0.2} tono="oscuro" />
          <Caja x={x + 0.04} y={y + 0.04} z={0.2} w={0.52} d={0.52} h={0.06} tono="silla" />
          <Caja x={x + 0.04} y={y + 0.02} z={0.26} w={0.52} d={0.06} h={0.4} tono="silla" />
        </g>
      );
    case 'mesaReunion':
      return (
        <g>
          <Caja x={x + 0.5} y={y + 0.35} w={w - 1} d={d - 0.7} h={h - 0.07} tono="oscuro" />
          <Caja x={x} y={y} z={h - 0.07} w={w} d={d} h={0.07} tono="claro" />
          <polygon className="of-teclado" points={pts([x + 0.6, y + d / 2 - 0.06, h], [x + w - 0.6, y + d / 2 - 0.06, h], [x + w - 0.6, y + d / 2 + 0.06, h], [x + 0.6, y + d / 2 + 0.06, h])} />
        </g>
      );
    case 'consola':
      return (
        <g>
          <Caja {...mu} />
          <polygon className="of-teclado" points={pts([x + 0.15, y + 0.3, h], [x + w - 0.15, y + 0.3, h], [x + w - 0.15, y + 0.62, h], [x + 0.15, y + 0.62, h])} />
          {[0.4, 0.62, 2.4, 2.62, 2.84].map((dx, i) => {
            const p = iso(x + dx, y + 0.46, h);
            return <circle key={dx} cx={p.x} cy={p.y} r="1.1" fill={i % 2 ? '#5eead4' : '#fbbf24'} />;
          })}
          <Monitor x={x + 1.12} y={y + 0.08} z={h} w={0.76} />
        </g>
      );
    case 'archivador': {
      const alto = (h - 0.16) / 3;
      return (
        <g>
          <Caja {...mu} />
          {[0, 1, 2].map((k) => {
            const z0 = 0.08 + k * alto;
            const tirador = [iso(x + w / 2 - 0.16, y + d, z0 + alto * 0.62), iso(x + w / 2 + 0.16, y + d, z0 + alto * 0.62)] as const;
            return (
              <g key={k}>
                <polygon className="of-cajon" points={pts([x + 0.08, y + d, z0 + 0.03], [x + w - 0.08, y + d, z0 + 0.03], [x + w - 0.08, y + d, z0 + alto - 0.03], [x + 0.08, y + d, z0 + alto - 0.03])} />
                <line className="of-filo" x1={tirador[0].x} y1={tirador[0].y} x2={tirador[1].x} y2={tirador[1].y} />
              </g>
            );
          })}
        </g>
      );
    }
    case 'cajas':
      return (
        <g>
          <Caja {...mu} tono="carton" />
          <Caja x={x + 0.12} y={y + 0.14} z={h} w={w - 0.32} d={d - 0.32} h={h * 0.75} tono="carton" />
          <polyline points={pts([x + 0.12 + (w - 0.32) / 2, y + 0.14, h * 1.75], [x + 0.12 + (w - 0.32) / 2, y + d - 0.18, h * 1.75], [x + 0.12 + (w - 0.32) / 2, y + d - 0.18, h * 1.4])} fill="none" stroke="rgba(230, 240, 255, 0.4)" strokeWidth="1.2" />
        </g>
      );
    case 'rack': {
      const semilla = Math.round(x * 10);
      return (
        <g>
          <Caja {...mu} tono="oscuro" />
          {[0, 1, 2, 3, 4, 5, 6].flatMap((fila) =>
            [0, 1, 2, 3].map((col) => {
              const p = iso(x + 0.16 + col * 0.19, y + d, 0.22 + fila * 0.21);
              const n = (fila * 5 + col * 3 + semilla) % 7;
              return <circle key={`${fila}-${col}`} className={n < 2 ? 'of-led' : undefined} cx={p.x} cy={p.y} r="1" fill={n === 0 ? '#5eead4' : n === 1 ? '#fbbf24' : n < 5 ? '#38bdf8' : 'rgba(56, 189, 248, 0.22)'} />;
            }),
          )}
          {[0.3, 0.6, 0.9, 1.2].map((z) => (
            <polyline key={z} points={pts([x + w, y + 0.12, z], [x + w, y + d - 0.12, z])} stroke="rgba(125, 211, 252, 0.28)" strokeWidth="0.7" fill="none" />
          ))}
        </g>
      );
    }
    case 'planta':
      return <Planta mu={mu} />;
    case 'banco':
      return (
        <g>
          <Caja x={x + 0.12} y={y + 0.1} w={0.1} d={d - 0.2} h={h - 0.06} tono="oscuro" />
          <Caja x={x + w - 0.22} y={y + 0.1} w={0.1} d={d - 0.2} h={h - 0.06} tono="oscuro" />
          <Caja x={x} y={y} z={h - 0.06} w={w} d={d} h={0.06} tono="claro" />
        </g>
      );
    case 'cenicero': {
      const c = iso(x + w / 2, y + d / 2, h);
      return (
        <g>
          <Caja x={x + w / 2 - 0.05} y={y + d / 2 - 0.05} w={0.1} d={0.1} h={h} tono="oscuro" />
          <ellipse className="of-borde" cx={c.x} cy={c.y} rx="5.4" ry="2.7" fill="#2c4d85" />
          <path className="of-humo" d={`M ${c.x} ${c.y - 2} q 2.4 -3 0 -6 q -2.4 -3 0 -6`} fill="none" stroke="rgba(230, 240, 255, 0.3)" strokeWidth="1" strokeLinecap="round" />
        </g>
      );
    }
    case 'mesaAlta': {
      const c = iso(x + w / 2, y + d / 2, h);
      const pie = iso(x + w / 2, y + d / 2, 0);
      return (
        <g>
          <ellipse className="of-borde" cx={pie.x} cy={pie.y} rx="6" ry="3" fill="#0d1a31" />
          <Caja x={x + w / 2 - 0.05} y={y + d / 2 - 0.05} w={0.1} d={0.1} h={h} tono="oscuro" />
          <ellipse className="of-borde" cx={c.x} cy={c.y} rx="14" ry="7" fill="#2c4d85" />
          <ellipse cx={c.x - 4} cy={c.y - 1.4} rx="2.2" ry="1.2" fill="#e6f0ff" />
          <rect x={c.x - 6.2} y={c.y - 5} width="4.4" height="3.6" rx="0.8" fill="#e6f0ff" />
          <rect x={c.x + 2.4} y={c.y - 3.4} width="4.4" height="3.6" rx="0.8" fill="#fbbf24" />
        </g>
      );
    }
    case 'maquina':
      return (
        <g>
          <Caja {...mu} tono="oscuro" />
          <polygon className="of-pantalla" points={pts([x + 0.1, y + d, 0.62], [x + w - 0.1, y + d, 0.62], [x + w - 0.1, y + d, h - 0.14], [x + 0.1, y + d, h - 0.14])} fill="url(#of-cristal)" />
          <polygon points={pts([x + 0.22, y + d, 0.2], [x + w - 0.22, y + d, 0.2], [x + w - 0.22, y + d, 0.46], [x + 0.22, y + d, 0.46])} fill="#050c1a" stroke="rgba(125, 211, 252, 0.4)" strokeWidth="0.6" />
        </g>
      );
    case 'impresora':
      return (
        <g>
          <Caja x={x} y={y} w={w} d={d} h={h - 0.16} />
          <Caja x={x + 0.05} y={y + 0.05} z={h - 0.16} w={w - 0.1} d={d - 0.1} h={0.16} tono="claro" />
          <polygon points={pts([x + 0.25, y + 0.2, h], [x + w - 0.25, y + 0.2, h], [x + w - 0.25, y + d - 0.25, h], [x + 0.25, y + d - 0.25, h])} fill="rgba(230, 240, 255, 0.85)" />
        </g>
      );
    case 'valla':
      return (
        <g>
          <Caja x={x} y={y} w={0.08} d={d} h={h} tono="oscuro" />
          <Caja x={x + w - 0.08} y={y} w={0.08} d={d} h={h} tono="oscuro" />
          <polygon points={pts([x, y + d, h * 0.45], [x + w, y + d, h * 0.45], [x + w, y + d, h * 0.95], [x, y + d, h * 0.95])} fill="url(#of-rayas)" stroke="#f59e0b" strokeWidth="0.6" />
        </g>
      );
    case 'cono': {
      const c = iso(x + w / 2, y + d / 2);
      return (
        <g>
          <ellipse cx={c.x} cy={c.y} rx="6" ry="3" fill="#b45309" />
          <path d={`M ${c.x - 4.2} ${c.y} L ${c.x} ${c.y - 14} L ${c.x + 4.2} ${c.y} Z`} fill="#f59e0b" />
          <path d={`M ${c.x - 2.5} ${c.y - 5.6} H ${c.x + 2.5} L ${c.x + 1.7} ${c.y - 8.4} H ${c.x - 1.7} Z`} fill="#fef3c7" />
        </g>
      );
    }
  }
});

/** Tramos de un muro, quitando los huecos de las puertas. */
function tramos(r: Room, lado: Lado): [number, number][] {
  const [min, max] = lado === 'norte' || lado === 'sur' ? [r.x, r.x + r.w] : [r.y, r.y + r.d];
  const huecos = r.puertas.filter((p) => p.lado === lado).sort((a, b) => a.desde - b.desde);
  const out: [number, number][] = [];
  let a = min;
  for (const hueco of huecos) {
    if (hueco.desde > a) out.push([a, hueco.desde]);
    a = hueco.hasta;
  }
  if (a < max) out.push([a, max]);
  return out;
}

/** Punto de un muro: `t` a lo largo del lado, `z` de altura. */
function enMuro(r: Room, lado: Lado, t: number, z: number): P3 {
  if (lado === 'norte') return [t, r.y, z];
  if (lado === 'sur') return [t, r.y + r.d, z];
  if (lado === 'oeste') return [r.x, t, z];
  return [r.x + r.w, t, z];
}

/** Muro de cristal (alto al fondo, bajo delante) o barandilla en la terraza. */
function Muro({ r, lado }: { r: Room; lado: Lado }) {
  const fondo = lado === 'norte' || lado === 'oeste';
  const h = r.abierta ? 0.5 : fondo ? MURO_ALTO : MURO_BAJO;
  const q = (t: number, z: number) => enMuro(r, lado, t, z);
  return (
    <g className={r.abierta ? 'of-baranda' : fondo ? 'of-muro of-muro-alto' : 'of-muro'}>
      {tramos(r, lado).map(([a, b]) => {
        const postes: number[] = [];
        const paso = r.abierta ? 1 : 1.5;
        for (let t = a + paso; t < b - 0.3; t += paso) postes.push(t);
        return (
          <g key={a}>
            {!r.abierta && <polygon className="of-cristal" points={pts(q(a, 0), q(b, 0), q(b, h), q(a, h))} />}
            {(r.abierta || fondo) && postes.map((t) => <polyline key={t} className="of-montante" points={pts(q(t, 0), q(t, h))} />)}
            <polyline className="of-montante" points={pts(q(a, 0), q(a, h))} />
            <polyline className="of-montante" points={pts(q(b, 0), q(b, h))} />
            <polyline className="of-canto" points={pts(q(a, h), q(b, h))} />
          </g>
        );
      })}
      {/* Dintel: en los muros altos la puerta es un hueco con marco */}
      {fondo && !r.abierta && r.puertas.filter((p) => p.lado === lado).map((p) => <polyline key={p.desde} className="of-canto" points={pts(q(p.desde, h), q(p.hasta, h))} />)}
    </g>
  );
}

const BARRAS = [0.36, 0.62, 0.44, 0.82, 0.55, 0.92];
const TARJETAS = [3, 2, 3];
const LINEAS = [0.62, 0.4, 0.74, 0.3, 0.56, 0.46];
const PUNTOS: [number, number][] = [
  [0.18, 0.62],
  [0.34, 0.34],
  [0.52, 0.7],
  [0.7, 0.42],
  [0.86, 0.66],
];

/** Pantalla encendida en un muro del fondo, con su contenido dibujado sobre el plano del muro. */
function PantallaSvg({ p, r }: { p: Pantalla; r: Room }) {
  const f = (u: number, v: number): P3 => {
    const t = p.desde + u * (p.hasta - p.desde);
    const z = p.z0 + v * (p.z1 - p.z0);
    return p.lado === 'norte' ? [t, r.y + 0.03, z] : [r.x + 0.03, t, z];
  };
  const quad = (u0: number, v0: number, u1: number, v1: number) => pts(f(u0, v0), f(u1, v0), f(u1, v1), f(u0, v1));
  return (
    <g className="of-pantalla">
      <polygon points={quad(0, 0, 1, 1)} fill="url(#of-cristal)" stroke="#7dd3fc" strokeWidth="0.9" />
      {p.tipo === 'graficas' && (
        <g>
          {BARRAS.map((alto, i) => (
            <polygon key={i} points={quad(0.08 + i * 0.15, 0.12, 0.18 + i * 0.15, 0.12 + alto * 0.72)} fill={i % 3 === 2 ? '#5eead4' : '#38bdf8'} fillOpacity="0.85" />
          ))}
          <polyline points={pts(...BARRAS.map((alto, i): P3 => f(0.13 + i * 0.15, 0.3 + (1 - alto) * 0.55)))} fill="none" stroke="#a5b4fc" strokeWidth="1" />
        </g>
      )}
      {p.tipo === 'mapa' && (
        <g>
          {[0.2, 0.4, 0.6, 0.8].map((u) => (
            <polyline key={u} points={pts(f(u, 0.06), f(u, 0.94))} stroke="rgba(125, 211, 252, 0.25)" strokeWidth="0.6" />
          ))}
          {[0.33, 0.66].map((v) => (
            <polyline key={v} points={pts(f(0.03, v), f(0.97, v))} stroke="rgba(125, 211, 252, 0.25)" strokeWidth="0.6" />
          ))}
          <polyline points={pts(...PUNTOS.map(([u, v]): P3 => f(u, v)))} fill="none" stroke="#818cf8" strokeWidth="0.9" />
          {PUNTOS.map(([u, v], i) => {
            const c = iso(...f(u, v));
            return <circle key={i} className={i === 2 ? 'of-led' : undefined} cx={c.x} cy={c.y} r={i === 2 ? 2.4 : 1.6} fill={i === 2 ? '#fbbf24' : '#5eead4'} />;
          })}
        </g>
      )}
      {p.tipo === 'kanban' &&
        TARJETAS.flatMap((n, col) =>
          Array.from({ length: n }, (_, k) => (
            <polygon key={`${col}-${k}`} points={quad(0.06 + col * 0.31, 0.78 - k * 0.24, 0.32 + col * 0.31, 0.94 - k * 0.24)} fill={col === 2 ? '#5eead4' : col === 1 ? '#fbbf24' : '#38bdf8'} fillOpacity={0.85 - k * 0.2} />
          )),
        )}
      {p.tipo === 'codigo' &&
        LINEAS.map((largo, i) => (
          <polyline key={i} points={pts(f(0.08 + (i % 3 === 1 ? 0.08 : 0), 0.86 - i * 0.14), f(0.08 + largo, 0.86 - i * 0.14))} fill="none" stroke={i % 2 ? '#5eead4' : '#7dd3fc'} strokeWidth="1.3" strokeLinecap="round" />
        ))}
    </g>
  );
}

type Elegir = (id: string) => void;

/** Hueco en el suelo a efectos de orden de dibujo: quien anda es casi un punto, para no «chocar» con los muebles que roza. */
function huellaDe(a: Caminante): Rect {
  return a.ruta ? { x: a.x - 0.05, y: a.y - 0.05, w: 0.1, d: 0.1 } : huella(a);
}

/** Una personita en su sitio del suelo: se puede pulsar para ver su resumen. */
function Figura({ a, zona, elegida, onElegir }: { a: Caminante; zona: RoomId | null; elegida: boolean; onElegir?: Elegir }) {
  const anda = andando(a);
  const id = a.worker.id;
  const visible = opacidad(a);
  return (
    <g className="of-figura" transform={mover(iso(a.x, a.y))} opacity={visible < 1 ? visible.toFixed(2) : undefined} data-worker={id} onClick={onElegir && !a.sale ? () => onElegir(id) : undefined}>
      {elegida && <ellipse className="of-seleccion" cx="0" cy="0.5" rx="13" ry="5.6" />}
      <Persona look={a.worker.aspecto} pose={a.pose} gesto={gesto(a.worker, { pose: a.pose, andando: anda, zona })} andando={anda} desfase={(semilla(id) % 40) / 10} />
    </g>
  );
}

interface SalaProps {
  r: Room;
  gente: Caminante[];
  /** Persona elegida, solo si está en esta sala. */
  elegida: string | null;
  onElegir?: Elegir;
  /** Salas con panel (centro de control, archivador): al pulsar su suelo o su rótulo. */
  onSala?: (id: RoomId) => void;
  /** Mesas extra en uso (agentes dinámicos); solo cuenta en la sala principal. */
  mesasExtraN?: number;
}

/** Una sala solo se vuelve a dibujar si cambia alguien de los que tiene dentro. */
function mismaSala(a: SalaProps, b: SalaProps): boolean {
  return a.r === b.r && a.elegida === b.elegida && a.onElegir === b.onElegir && a.onSala === b.onSala && a.mesasExtraN === b.mesasExtraN && a.gente.length === b.gente.length && a.gente.every((g, i) => g === b.gente[i]);
}

const Sala = memo(function Sala({ r, gente, elegida, onElegir, onSala, mesasExtraN = 0 }: SalaProps) {
  const abrir = onSala && SALAS_PANEL[r.id] ? () => onSala(r.id) : undefined;
  const activa = gente.some((c) => c.worker.estado === 'trabajando' && !c.ruta);
  const contenido = ordenar<{ r: Rect; el: ReactNode }>([
    ...[...MUEBLES[r.id], ...sillas(r.id), ...(r.id === 'principal' ? [...mesasExtra(mesasExtraN), ...sillasExtra(mesasExtraN)] : [])].map((mu) => ({ r: mu as Rect, el: <MuebleSvg key={mu.id} mu={mu} /> })),
    ...gente.map((a) => ({ r: huellaDe(a), el: <Figura key={a.worker.id} a={a} zona={r.id} elegida={elegida === a.worker.id} onElegir={onElegir} /> })),
  ]);
  const tablas: number[] = [];
  if (r.abierta) for (let t = r.y + 0.5; t < r.y + r.d; t += 0.5) tablas.push(t);
  return (
    <g
      className={`of-sala of-sala-${r.id}${activa ? ' activa' : ''}${abrir ? ' pulsable' : ''}`}
      data-sala={r.id}
      // Pulsar cualquier parte de la sala (suelo, muebles, pantallas) abre su panel; las personitas abren su resumen.
      onClick={abrir && ((e: MouseEvent) => !(e.target as Element).closest('[data-worker]') && abrir())}
    >
      <polygon
        className="of-suelo-sala"
        points={pts([r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.d], [r.x, r.y + r.d])}
        role={abrir ? 'button' : undefined}
        tabIndex={abrir ? 0 : undefined}
        aria-label={abrir ? `Abrir ${r.nombre.toLowerCase()}` : undefined}
        onKeyDown={
          abrir &&
          ((e: KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            abrir();
          })
        }
      />
      {tablas.map((t) => (
        <polyline key={t} className="of-tabla" points={pts([r.x, t], [r.x + r.w, t])} />
      ))}
      <text className="of-rotulo" transform={enSuelo(r.x + 0.35, r.y + r.d - 0.3)}>
        {r.nombre.toUpperCase()}
      </text>
      <Muro r={r} lado="norte" />
      <Muro r={r} lado="oeste" />
      {PANTALLAS.filter((p) => p.sala === r.id).map((p) => (
        <PantallaSvg key={`${p.lado}-${p.desde}`} p={p} r={r} />
      ))}
      {contenido.map((c) => c.el)}
      <Muro r={r} lado="sur" />
      <Muro r={r} lado="este" />
    </g>
  );
}, mismaSala);

/** Felpudo con flechas en la entrada del piso (por donde llega y se va la gente de paso). */
function Entrada() {
  const { x, y } = ENTRADA;
  return (
    <g className="of-entrada">
      <polygon points={pts([x - 0.34, y - 0.45], [x + 0.34, y - 0.45], [x + 0.34, y + 0.75], [x - 0.34, y + 0.75])} />
      {[0, 0.38].map((dy) => (
        <polyline key={dy} points={pts([x - 0.18, y - 0.12 + dy], [x, y + 0.08 + dy], [x + 0.18, y - 0.12 + dy])} />
      ))}
    </g>
  );
}

const SIN_GENTE: Caminante[] = [];
const GROSOR = 0.4;
const VIEWBOX = '-384 -68 924 546';

/** Losa del piso con su canto y la cuadrícula. */
function Losa() {
  const { w, d } = FLOOR;
  const lineas: ReactNode[] = [];
  for (let i = 1; i < w; i++) lineas.push(<polyline key={`x${i}`} points={pts([i, 0], [i, d])} />);
  for (let j = 1; j < d; j++) lineas.push(<polyline key={`y${j}`} points={pts([0, j], [w, j])} />);
  const centro = iso(w / 2, d / 2);
  return (
    <g>
      <ellipse cx={centro.x} cy={centro.y + 34} rx="500" ry="262" fill="url(#of-resplandor)" />
      <polygon points={pts([w, 0], [w, d], [w, d, -GROSOR], [w, 0, -GROSOR])} fill="#07101f" className="of-borde" />
      <polygon points={pts([0, d], [w, d], [w, d, -GROSOR], [0, d, -GROSOR])} fill="#0a1528" className="of-borde" />
      <polygon points={pts([0, 0], [w, 0], [w, d], [0, d])} fill="#0c1830" className="of-borde" />
      <g className="of-cuadricula">{lineas}</g>
    </g>
  );
}

function Defs() {
  return (
    <defs>
      <radialGradient id="of-resplandor">
        <stop offset="0" stopColor="#38bdf8" stopOpacity="0.2" />
        <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="of-halo">
        <stop offset="0" stopColor="#7dd3fc" stopOpacity="0.55" />
        <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="of-cristal" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#0f3b66" />
        <stop offset="1" stopColor="#06203c" />
      </linearGradient>
      <pattern id="of-rayas" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="8" height="8" fill="#1c1917" />
        <rect width="4" height="8" fill="#f59e0b" />
      </pattern>
    </defs>
  );
}

const OBRAS: Mueble[] = [
  { id: 'valla-1', tipo: 'valla', x: 3, y: 3, w: 2.4, d: 0.12, h: 0.9 },
  { id: 'valla-2', tipo: 'valla', x: 9.5, y: 8.6, w: 2.4, d: 0.12, h: 0.9 },
  { id: 'valla-3', tipo: 'valla', x: 14.5, y: 4.2, w: 2.4, d: 0.12, h: 0.9 },
  { id: 'cajas-obra-1', tipo: 'cajas', x: 6.4, y: 5.2, w: 1.2, d: 1, h: 0.5 },
  { id: 'cajas-obra-2', tipo: 'cajas', x: 15.6, y: 9.8, w: 1, d: 1, h: 0.5 },
  { id: 'cono-1', tipo: 'cono', x: 2.2, y: 9.4, w: 0.4, d: 0.4, h: 0.5 },
  { id: 'cono-2', tipo: 'cono', x: 8.2, y: 11.4, w: 0.4, d: 0.4, h: 0.5 },
  { id: 'cono-3', tipo: 'cono', x: 12.6, y: 2, w: 0.4, d: 0.4, h: 0.5 },
  { id: 'cono-4', tipo: 'cono', x: 17.8, y: 6.6, w: 0.4, d: 0.4, h: 0.5 },
];

export interface FloorPlanProps {
  /** Número y nombre del piso (rótulo del pasillo). */
  numero: number;
  nombre: string;
  /** Piso sin estrenar: losa vacía con vallas. */
  enObras?: boolean;
  actividad: FloorActivity | null;
  /** Personita elegida (se marca con un aro en el suelo). */
  elegida?: string | null;
  /** Al pulsar una personita o su etiqueta. */
  onElegir?: (id: string) => void;
  /** Al pulsar el centro de control o el archivador. */
  onSala?: (id: RoomId) => void;
}

export function FloorPlan({ numero, nombre, enObras = false, actividad, elegida = null, onElegir, onSala }: FloorPlanProps) {
  const colocados = useMemo(() => (enObras ? [] : colocar(actividad?.workers ?? [])), [enObras, actividad]);
  const gente = useMovimiento(colocados);
  const extraN = mesasExtraNecesarias(actividad?.workers ?? []);

  if (enObras) {
    return (
      <svg className="of-plan of-en-obras" viewBox={VIEWBOX} role="img" aria-label={`Piso ${numero}, en obras`}>
        <Defs />
        <Losa />
        {ordenar(OBRAS.map((mu) => ({ r: mu as Rect, mu }))).map(({ mu }) => (
          <MuebleSvg key={mu.id} mu={mu} />
        ))}
        <text className="of-rotulo of-rotulo-obras" transform={enSuelo(6.2, 7.6)}>
          {`PISO ${numero} · EN OBRAS`}
        </text>
      </svg>
    );
  }

  const porZona = new Map<RoomId | null, Caminante[]>();
  for (const a of gente) {
    const zona = zonaDe(a);
    porZona.set(zona, [...(porZona.get(zona) ?? []), a]);
  }
  const enSala = (id: RoomId) => porZona.get(id) ?? SIN_GENTE;

  const zonas = ordenar<{ r: Rect; el: ReactNode }>([
    ...ROOMS.map((r) => ({ r: r as Rect, el: <Sala key={r.id} r={r} gente={enSala(r.id)} elegida={enSala(r.id).some((a) => a.worker.id === elegida) ? elegida : null} onElegir={onElegir} onSala={onSala} mesasExtraN={r.id === 'principal' ? extraN : 0} /> })),
    ...PASILLO.map((mu) => ({ r: mu as Rect, el: <MuebleSvg key={mu.id} mu={mu} /> })),
    // Quien va por el pasillo se ordena entre las salas: por detrás de las de delante y por delante de las del fondo.
    ...(porZona.get(null) ?? []).map((a) => ({ r: huellaDe(a), el: <Figura key={a.worker.id} a={a} zona={null} elegida={elegida === a.worker.id} onElegir={onElegir} /> })),
  ]);

  return (
    <svg className="of-plan" viewBox={VIEWBOX} role="group" aria-label={`Planta del piso ${numero}, ${nombre}`}>
      <Defs />
      <Losa />
      <text className="of-rotulo of-rotulo-piso" transform={enSuelo(5.6, 5.6)}>
        {`PISO ${numero} · ${nombre.toUpperCase()}`}
      </text>
      <Entrada />
      {zonas.map((z) => z.el)}
      <g className="of-etiquetas">
        {[...gente]
          .sort((a, b) => a.x + a.y - (b.x + b.y))
          .map((a) => {
            const w = a.worker;
            const visible = opacidad(a);
            const pulsar = onElegir && !a.sale ? () => onElegir(w.id) : undefined;
            return (
              <g
                key={w.id}
                className="of-etiqueta-g"
                transform={mover(iso(a.x, a.y))}
                opacity={visible < 1 ? visible.toFixed(2) : undefined}
                role={pulsar ? 'button' : undefined}
                tabIndex={pulsar ? 0 : undefined}
                aria-label={pulsar ? `${w.puesto}: ${TEXTO_ESTADO[w.estado]}. Ver resumen` : undefined}
                aria-pressed={pulsar ? elegida === w.id : undefined}
                onClick={pulsar}
                onKeyDown={
                  pulsar &&
                  ((e: KeyboardEvent) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    pulsar();
                  })
                }
              >
                <Etiqueta worker={w} pose={a.pose} />
              </g>
            );
          })}
      </g>
    </svg>
  );
}
