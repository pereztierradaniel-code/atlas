// Geometria del cerebro de nodos de Atlas. Funcion pura y determinista (misma semilla = mismo cerebro).
// Referencia exacta: buildBrain de tasks/atlas-rediseno/maqueta.html.
// Solo los dos hemisferios (sin cerebelo ni tronco), con cisura central, lobulo temporal y pliegues.
// Ejes: x = lateral, y = arriba (y positivo es arriba), z = frente. Unidades: el cerebro mide 2 de largo.
// Grupos: 0 corteza, 1 interior (incluye el nucleo central).

export interface BrainOptions {
  seed?: number;
  /** 1 = ~6.400 nodos y ~10.700 conexiones (por defecto). 0,5 = ~3.200 (calidad baja). 2 = ~12.800. */
  density?: number;
}

export interface BrainGeometry {
  count: number;
  positions: Float32Array;
  groups: Uint8Array;
  /** Brillo de cada nodo (0-1): las crestas de los pliegues brillan mas que los bordes de los surcos. */
  bright: Float32Array;
  /** Pares de indices (a, b) de cada conexion. */
  edges: Uint32Array;
  /** Posicion en `edges` (indice del array plano, siempre par) donde empiezan las fibras largas. */
  local: number;
  /** Nodos principales: 1 de cada 13 en las crestas. */
  hubs: Uint32Array;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Puntos repartidos de forma uniforme sobre la esfera (espiral de Fibonacci). */
function fibonacciSphere(n: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const t = golden * i;
    out.push([Math.cos(t) * r, y, Math.sin(t) * r]);
  }
  return out;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Medidas de la forma.
const A = 0.52; // semiancho de cada hemisferio
const BV = 0.74; // altura
const OFF = 0.3; // separacion del centro de cada hemisferio
const BOT = 0.68; // aplastado de la base
const SUL = 0.36; // umbral de surco en el campo de pliegues

/** Campo de pliegues: franjas onduladas. |fold| cerca de 0 = surco (oscuro, hundido); cerca de 1 = cresta. */
const fold = (x: number, y: number, z: number, s: number) =>
  Math.sin(
    z * 12 +
      3.4 * Math.sin(4.6 * y + 2.2 * Math.sin(3.7 * z + 1)) +
      2.4 * Math.sin(6.5 * Math.abs(x) + 1.3 * y) +
      1.3 * Math.sin(9 * y + 3 * z) +
      (s > 0 ? 0 : 1.7),
  );

const inTemporal = (x: number, y: number, z: number, s: number) => {
  const yy = y + 0.16 * (z - 0.02);
  return ((x - s * 0.5) / 0.24) ** 2 + ((yy + 0.36) / 0.22) ** 2 + ((z - 0.02) / 0.52) ** 2 < 1;
};

const inMain = (x: number, y: number, z: number) =>
  ((Math.abs(x) - OFF) / A) ** 2 + (y / (BV * BOT)) ** 2 + z * z < 0.94;

export function generateBrain(opts: BrainOptions = {}): BrainGeometry {
  const rnd = mulberry32(opts.seed ?? 7);
  const density = Math.max(0.05, opts.density ?? 1);
  const dirs = Math.round(4400 * density);
  const P: number[] = [];
  const B: number[] = [];
  const K: number[] = [];
  const SG: number[] = []; // hemisferio de cada nodo (-1, 1; 0 en el nucleo)

  // Aplica los pliegues: las crestas sobresalen y brillan; los surcos se vacian.
  const put = (x: number, y: number, z: number, s: number, cx: number, cy: number, cz: number) => {
    const a = Math.abs(fold(x, y, z, s));
    if (a < SUL) {
      const d = 1 - a / SUL;
      if (rnd() < 0.35 + 0.65 * d) return;
    }
    const k = 1 + 0.055 * (smooth(0, 0.9, a) - 0.5);
    P.push(cx + (x - cx) * k, cy + (y - cy) * k, cz + (z - cz) * k);
    B.push(0.3 + 0.7 * smooth(SUL * 0.6, 0.95, a));
    K.push(0);
    SG.push(s);
  };
  const jit = () => (rnd() - 0.5) * 0.03;

  for (const s of [-1, 1]) {
    for (let [dx, dy, dz] of fibonacciSphere(dirs)) {
      // Ruido en la direccion: rompe la espiral regular de Fibonacci.
      dx += jit();
      dy += jit();
      dz += jit();
      const L = Math.hypot(dx, dy, dz);
      dx /= L;
      dy /= L;
      dz /= L;
      const lat = s * dx;
      if (lat < -0.52) continue;
      const wx = 1 - 0.24 * smooth(0.25, 1, dz) - 0.14 * smooth(0.35, 1, -dz);
      let x = s * (OFF + A * lat * wx);
      let y = BV * dy;
      const z = dz * (1 - 0.06 * lat);
      if (dy < 0) {
        y *= BOT;
        y *= 1 - 0.36 * smooth(0.15, 0.9, dz);
      }
      // Cisura central: la cara interna queda plana y poco poblada.
      if (s * x < 0.03) {
        if (rnd() < 0.65) continue;
        x = s * 0.03;
      }
      if (inTemporal(x, y, z, s)) continue;
      put(x, y, z, s, s * OFF, 0, 0);
    }
    // Lobulo temporal.
    for (let [dx, dy, dz] of fibonacciSphere(Math.round(dirs * 0.17))) {
      dx += jit() * 2;
      dy += jit() * 2;
      dz += jit() * 2;
      const z = 0.02 + 0.52 * dz;
      const x = s * 0.5 + 0.24 * dx;
      const y = -0.36 + 0.22 * dy - 0.16 * (z - 0.02);
      if (inMain(x, y, z)) continue;
      put(x, y, z, s, s * 0.5, -0.36, 0.02);
    }
  }
  const surf = B.length;

  // Nodos interiores: dan volumen.
  const inner = Math.round(dirs * 0.14);
  for (let i = 0; i < inner; i++) {
    let u: number, v: number, w: number;
    do {
      u = rnd() * 2 - 1;
      v = rnd() * 2 - 1;
      w = rnd() * 2 - 1;
    } while (u * u + v * v + w * w > 1);
    const s = rnd() < 0.5 ? -1 : 1;
    P.push(s * (0.08 + A * 0.8 * Math.abs(u)), BV * 0.7 * v * (v < 0 ? BOT : 1), 0.78 * w);
    B.push(0.3);
    K.push(1);
    SG.push(s);
  }

  // Nucleo central (cuerpo calloso): de aqui salen las fibras largas hacia la corteza.
  const core0 = B.length;
  for (let i = 0; i < 14; i++) {
    const a = -1 + (2 * i) / 13;
    P.push((i % 2 ? 1 : -1) * 0.05, -0.04 + 0.13 * Math.cos(a * 1.4), 0.42 * a);
    B.push(0.9);
    K.push(1);
    SG.push(0);
  }

  const count = B.length;
  const positions = Float32Array.from(P);
  const X = (i: number): number => positions[i] as number;

  // Conexiones: 3 vecinos mas cercanos (cuadricula espacial). La celda crece al bajar la densidad.
  const cell = 0.085 / Math.sqrt(density);
  const grid = new Map<string, number[]>();
  const key = (a: number, b: number, c: number) => `${a},${b},${c}`;
  for (let i = 0; i < count; i++) {
    const k = key(Math.floor(X(i * 3) / cell), Math.floor(X(i * 3 + 1) / cell), Math.floor(X(i * 3 + 2) / cell));
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }
  const seen = new Set<number>();
  const edges: number[] = [];
  const pushEdge = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const k = lo * count + hi;
    if (lo === hi || seen.has(k)) return;
    seen.add(k);
    edges.push(lo, hi);
  };
  for (let i = 0; i < count; i++) {
    const px = X(i * 3), py = X(i * 3 + 1), pz = X(i * 3 + 2);
    const cx = Math.floor(px / cell), cy = Math.floor(py / cell), cz = Math.floor(pz / cell);
    const best: [number, number][] = [];
    for (let ox = -1; ox <= 1; ox++)
      for (let oy = -1; oy <= 1; oy++)
        for (let oz = -1; oz <= 1; oz++) {
          const list = grid.get(key(cx + ox, cy + oy, cz + oz));
          if (!list) continue;
          for (const j of list) {
            if (j === i) continue;
            const dd = (px - X(j * 3)) ** 2 + (py - X(j * 3 + 1)) ** 2 + (pz - X(j * 3 + 2)) ** 2;
            if (dd > cell * cell) continue;
            if (best.length < 3 || dd < (best[best.length - 1] as [number, number])[0]) {
              best.push([dd, j]);
              best.sort((p, q) => p[0] - q[0]);
              if (best.length > 3) best.pop();
            }
          }
        }
    // Una conexion no cruza un surco: asi cada circunvolucion queda como una isla de malla.
    for (const [, j] of best) {
      if (
        i < surf &&
        j < surf &&
        SG[i] === SG[j] &&
        Math.abs(fold((px + X(j * 3)) / 2, (py + X(j * 3 + 1)) / 2, (pz + X(j * 3 + 2)) / 2, SG[i] as number)) < SUL * 0.55
      )
        continue;
      pushEdge(i, j);
    }
  }

  // A partir de aqui, fibras largas desde la corteza al nucleo (se dibujan mas tenues).
  const local = edges.length;
  const fibers = Math.round(200 * density);
  for (let t = 0; t < fibers; t++) {
    const a = Math.floor(rnd() * surf);
    let b = core0;
    let bd = 9;
    for (let c = core0; c < count; c++) {
      const dd = (X(a * 3) - X(c * 3)) ** 2 + (X(a * 3 + 1) - X(c * 3 + 1)) ** 2 + (X(a * 3 + 2) - X(c * 3 + 2)) ** 2;
      if (dd < bd) {
        bd = dd;
        b = c;
      }
    }
    pushEdge(a, b);
  }
  for (let c = core0; c < count - 1; c++) pushEdge(c, c + 1);

  const hubs: number[] = [];
  for (let i = 0; i < surf; i += 13) if ((B[i] as number) > 0.75) hubs.push(i);

  return {
    count,
    positions,
    groups: Uint8Array.from(K),
    bright: Float32Array.from(B),
    edges: Uint32Array.from(edges),
    local,
    hubs: Uint32Array.from(hubs),
  };
}
