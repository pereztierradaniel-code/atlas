// businessOS · lógica pura del núcleo 3D y del gesto de paso (sin Three.js ni DOM: se prueba en node).
import type { WorkerStatus } from '@shared/oficina';

export type Vec3 = readonly [number, number, number];

/** Pseudoaleatorio determinista (mulberry32): la esfera sale siempre igual. */
export function aleatorio(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nodos repartidos por igual sobre la esfera (espiral de Fibonacci) con un leve temblor de radio. */
export function esferaFibonacci(n: number, r: number, seed = 11): Float32Array {
  const out = new Float32Array(n * 3);
  const rnd = aleatorio(seed);
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const rr = Math.sqrt(1 - y * y);
    const th = ga * i + (rnd() - 0.5) * 0.35;
    const j = r * (1 + (rnd() - 0.5) * 0.05);
    out[i * 3] = Math.cos(th) * rr * j;
    out[i * 3 + 1] = y * j;
    out[i * 3 + 2] = Math.sin(th) * rr * j;
  }
  return out;
}

/** Une cada nodo con sus `k` vecinos más cercanos. Pares de índices, sin aristas repetidas. */
export function aristasVecinas(pos: ArrayLike<number>, k: number): Uint32Array {
  const n = Math.floor(pos.length / 3);
  const vistos = new Set<number>();
  const out: number[] = [];
  const d = new Float64Array(n);
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3]!;
    const y = pos[i * 3 + 1]!;
    const z = pos[i * 3 + 2]!;
    for (let j = 0; j < n; j++) {
      const dx = pos[j * 3]! - x;
      const dy = pos[j * 3 + 1]! - y;
      const dz = pos[j * 3 + 2]! - z;
      d[j] = i === j ? Infinity : dx * dx + dy * dy + dz * dz;
    }
    idx.sort((a, b) => d[a]! - d[b]!);
    for (let m = 0; m < k && m < n - 1; m++) {
      const j = idx[m]!;
      const key = i < j ? i * n + j : j * n + i;
      if (vistos.has(key)) continue;
      vistos.add(key);
      out.push(i, j);
    }
  }
  return Uint32Array.from(out);
}

/** Punto de una Bézier cuadrática a → (control c) → b. */
export function puntoBezier(a: Vec3, c: Vec3, b: Vec3, t: number): [number, number, number] {
  const u = 1 - t;
  return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1], u * u * a[2] + 2 * u * t * c[2] + t * t * b[2]];
}

/**
 * Arco del núcleo a una oficina: sale de la superficie de la esfera (radio `r`) en la dirección de la oficina
 * y se abomba hacia fuera y hacia arriba, como un haz que salta.
 */
export function arcoOficina(oficina: Vec3, r: number): { a: Vec3; c: Vec3; b: Vec3 } {
  const l = Math.hypot(...oficina) || 1;
  const dir: Vec3 = [oficina[0] / l, oficina[1] / l, oficina[2] / l];
  const a: Vec3 = [dir[0] * r * 1.01, dir[1] * r * 1.01, dir[2] * r * 1.01];
  // Control: punto medio empujado hacia fuera (radial) y un poco hacia arriba.
  const mid = (r + l) / 2;
  const c: Vec3 = [dir[0] * mid * 1.32, dir[1] * mid * 1.32 + 0.35, dir[2] * mid * 1.32];
  return { a, c, b: oficina };
}

/**
 * Dónde va cada oficina. La primera, arriba a la derecha y algo hacia la cámara (donde la deja el boceto C);
 * las siguientes, repartidas alrededor del núcleo en un anillo inclinado.
 */
export function posicionesOficinas(n: number): Vec3[] {
  const dist = 2.05;
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const ang = 0.72 + (i * Math.PI * 2) / Math.max(n, 1); // 0.72 rad ≈ arriba a la derecha
    const x = Math.cos(ang) * dist;
    const y = Math.sin(ang) * dist * 0.78;
    // Siempre algo hacia delante: si quedara detrás de la esfera no se podría pulsar.
    const z = 0.55 + Math.sin(ang * 2 + 0.6) * 0.2;
    const k = dist / Math.hypot(x, y, z);
    out.push([x * k, y * k, z * k]);
  }
  return out;
}

/** Tono de cada estado de agente: lo convierte en color el tema (ok, aviso, fallo, reposo, terminado). */
export type Tono = 'ok' | 'warn' | 'bad' | 'idle' | 'hi';
export function tonoEstado(e: WorkerStatus): Tono {
  switch (e) {
    case 'trabajando':
      return 'ok';
    case 'esperando':
    case 'ayuda':
      return 'warn';
    case 'error':
      return 'bad';
    case 'terminado':
      return 'hi';
    default:
      return 'idle';
  }
}

/** 0-1: cuánto trabaja una oficina. Acelera los haces de partículas. Esperar cuenta un poco. */
export function actividadOficina(estados: readonly WorkerStatus[]): number {
  if (!estados.length) return 0;
  let s = 0;
  for (const e of estados) s += e === 'trabajando' ? 1 : e === 'esperando' || e === 'ayuda' ? 0.3 : 0;
  return Math.min(1, s / estados.length);
}

const recorta = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Progreso del paso Atlas ⇄ businessOS al arrastrar. Entrando: del borde izquierdo hasta el centro (el cerebro).
 * Saliendo: de donde empieza el dedo hasta el centro, hacia la izquierda.
 */
export function progresoArrastre(o: { x0: number; x: number; ancho: number; entrando: boolean; base: number }): number {
  const centro = o.ancho / 2;
  if (o.entrando) return recorta(o.base + (o.x - o.x0) / Math.max(1, centro - o.x0));
  return recorta(o.base - (o.x0 - o.x) / Math.max(1, o.x0 - centro));
}

/**
 * Al soltar: lanzamiento rápido (velocidad en anchos de pantalla por segundo, + hacia businessOS) manda; si no,
 * basta con recorrer un 30 % del camino desde donde empezó.
 */
export function soltarPase(p: number, velocidad: number, desde: 0 | 1): 0 | 1 {
  if (velocidad > 0.6) return 1;
  if (velocidad < -0.6) return 0;
  return desde === 0 ? (p > 0.3 ? 1 : 0) : p < 0.7 ? 0 : 1;
}

/** Deslizamiento con dos dedos: dedos a la derecha (deltaX negativo) entra; a la izquierda, sale. */
export function avanzarRueda(p: number, deltaX: number, ancho: number): number {
  return recorta(p - deltaX / Math.max(1, ancho * 0.45));
}
