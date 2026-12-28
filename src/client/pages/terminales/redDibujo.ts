// Dibujo de las líneas de la red en un <canvas>: cada línea es un haz de hebras finas que se suman
// donde se cruzan (el brillo de la imagen de referencia), con punta de flecha y pulsos que viajan por ella
// cuando pasa información. Lo fijo se pinta una vez en un lienzo aparte; cada fotograma solo copia eso
// y añade los pulsos, para que 12 nodos con todas sus líneas sigan yendo fluidos.

import { puntoEnCurva, type Curva } from './red';

export interface LineaDibujo {
  clave: string;
  curva: Curva;
  hebras: Curva[];
  doble: boolean;
  /** Seleccionada o con el ratón encima. */
  marcada: boolean;
  /** Hay información pasando de → a / a → de. */
  fluye: boolean;
  fluyeVuelta: boolean;
}

export interface ColoresRed {
  /** «r, g, b» de las hebras, del núcleo de la línea y de los pulsos. */
  hebra: string;
  nucleo: string;
  pulso: string;
}

/** «#FF6B3D» → «255, 107, 61». Si no es un color hexadecimal, blanco. */
export function rgbDe(hex: string | undefined): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return '255, 255, 255';
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  return `${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}`;
}

function trazar(ctx: CanvasRenderingContext2D, curvas: readonly Curva[]) {
  ctx.beginPath();
  for (const c of curvas) {
    ctx.moveTo(c.p0.x, c.p0.y);
    ctx.bezierCurveTo(c.c1.x, c.c1.y, c.c2.x, c.c2.y, c.p1.x, c.p1.y);
  }
}

function flecha(ctx: CanvasRenderingContext2D, c: Curva, alFinal: boolean, tam: number) {
  const punta = alFinal ? c.p1 : c.p0;
  const desde = puntoEnCurva(c, alFinal ? 0.94 : 0.06);
  const ang = Math.atan2(punta.y - desde.y, punta.x - desde.x);
  ctx.beginPath();
  ctx.moveTo(punta.x, punta.y);
  ctx.lineTo(punta.x - tam * Math.cos(ang - 0.42), punta.y - tam * Math.sin(ang - 0.42));
  ctx.lineTo(punta.x - tam * Math.cos(ang + 0.42), punta.y - tam * Math.sin(ang + 0.42));
  ctx.closePath();
  ctx.fill();
}

/** Pinta todo lo que no se mueve: hebras, núcleo y flechas de cada línea, y la línea que se está arrastrando. */
export function pintarFijo(ctx: CanvasRenderingContext2D, ancho: number, alto: number, dpr: number, lineas: readonly LineaDibujo[], col: ColoresRed, provisional: Curva | null) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, ancho, alto);
  ctx.lineCap = 'round';
  ctx.globalCompositeOperation = 'lighter';
  for (const l of lineas) {
    const m = l.marcada ? 1.9 : 1;
    // halo ancho y muy suave
    trazar(ctx, [l.curva]);
    ctx.strokeStyle = `rgba(${col.hebra}, ${0.05 * m})`;
    ctx.lineWidth = 7;
    ctx.stroke();
    // hebras
    trazar(ctx, l.hebras);
    ctx.strokeStyle = `rgba(${col.hebra}, ${Math.min(0.6, 0.2 * m)})`;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    // núcleo
    trazar(ctx, [l.curva]);
    ctx.strokeStyle = `rgba(${col.nucleo}, ${Math.min(0.95, 0.5 * m)})`;
    ctx.lineWidth = l.marcada ? 1.8 : 1.1;
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const l of lineas) {
    ctx.fillStyle = `rgba(${col.nucleo}, ${l.marcada ? 1 : 0.85})`;
    flecha(ctx, l.curva, true, l.marcada ? 9 : 7);
    if (l.doble) flecha(ctx, l.curva, false, l.marcada ? 9 : 7);
  }
  if (provisional) {
    ctx.setLineDash([5, 5]);
    trazar(ctx, [provisional]);
    ctx.strokeStyle = `rgba(${col.pulso}, 0.9)`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

const PERIODO_MS = 1900;
/** Trozos de la estela de cada pulso. */
const COLA = 7;

function desfase(clave: string): number {
  let h = 0;
  for (let i = 0; i < clave.length; i++) h = (h * 31 + clave.charCodeAt(i)) | 0;
  return ((h >>> 0) % 1000) / 1000;
}

/** Pulsos de luz que recorren las líneas por las que pasa información. `t` en milisegundos. */
export function pintarPulsos(ctx: CanvasRenderingContext2D, dpr: number, lineas: readonly LineaDibujo[], col: ColoresRed, t: number) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  for (const l of lineas) {
    if (!l.fluye && !l.fluyeVuelta) continue;
    const base = desfase(l.clave);
    for (let k = 0; k < 2; k++) {
      const hebra = l.hebras[(k * 3) % Math.max(1, l.hebras.length)] ?? l.curva;
      const avance = (t / PERIODO_MS + base + k * 0.5) % 1;
      for (const vuelta of [false, true]) {
        if (vuelta ? !l.fluyeVuelta : !l.fluye) continue;
        // se apaga al salir y al llegar para que no «salte» en los extremos
        const fuerza = Math.sin(Math.PI * avance);
        // estela: trozos cada vez más tenues por detrás de la cabeza, como un cometa
        for (let c = COLA; c >= 1; c--) {
          const atras = avance - c * 0.018;
          if (atras <= 0) continue;
          const q = puntoEnCurva(hebra, vuelta ? 1 - atras : atras);
          ctx.fillStyle = `rgba(${col.pulso}, ${0.5 * fuerza * (1 - c / (COLA + 1))})`;
          ctx.beginPath();
          ctx.arc(q.x, q.y, 1.5 * (1 - c / (COLA + 2)), 0, Math.PI * 2);
          ctx.fill();
        }
        const p = puntoEnCurva(hebra, vuelta ? 1 - avance : avance);
        ctx.fillStyle = `rgba(${col.pulso}, ${0.18 * fuerza})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(${col.nucleo}, ${0.95 * fuerza})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.globalCompositeOperation = 'source-over';
}
