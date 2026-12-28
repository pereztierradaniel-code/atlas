import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { generateBrain } from './brainGeometry';
import { THEMES, type AtlasStatus, type AtlasTheme } from './theme';

export interface BrainCoreProps {
  /** 1 = ~6.400 nodos y ~10.700 conexiones (por defecto); 0,5 = calidad baja. */
  density?: number;
  /** Cada cambio dispara la reaccion «onda». */
  pulseToken: number;
  onFps?: (fps: number) => void;
  /** Tema de color: el cerebro cambia al instante, sin regenerar la geometria. */
  theme: AtlasTheme;
  /** Estado del nucleo: cambia la velocidad de las senales y el periodo de la onda. */
  status: AtlasStatus;
  /** Se llama una vez al generar la geometria. */
  onStats?: (s: { nodes: number; links: number }) => void;
  /** Nivel de audio real (0-1). Solo con sonido real late el cerebro al escuchar o hablar. */
  level?: { current: number };
  /** Cada cambio lanza un destello rojo que recorre el cerebro de punta a punta (avisos). */
  flashToken?: number;
  /** Hay un fallo activo (oficina o terminal): destello rojo y, al acabar, el cerebro se queda en rojo hasta que se resuelva. */
  alarm?: boolean;
  /** false = en espera (casi apagado). Al pasar a true se enciende girando rápido sobre sí mismo hasta quedarse como siempre. */
  awake?: boolean;
  /** true = deja de dibujar (se queda el último fotograma). Con el dashboard de cristal encima, ahorra GPU y evita tirones. */
  paused?: boolean;
}

const PULSE_MS = 1800;
const SIGNALS = 110;
const MAX_CURSOR_LINES = 120;
// Proyeccion igual que la maqueta: camara a 4,6 y 305 px por unidad en un lienzo de 840 px.
const CAM_D = 4.6;
const HALF_VIEW = 420 / 305;
const LIFT = 28 / 305;
const MOUSE_R = 64;

/** Parametros por estado (DISENO.md, punto 4). `breathe`: cuanto late con el nivel de audio real. */
const STATE: Record<AtlasStatus, { speed: number; every: number; breathe: number; needsSound: boolean }> = {
  idle: { speed: 1, every: 7000, breathe: 0, needsSound: false },
  listening: { speed: 1.4, every: 900, breathe: 0.03, needsSound: true },
  thinking: { speed: 3.4, every: 2600, breathe: 0, needsSound: false },
  speaking: { speed: 1.8, every: 700, breathe: 0.045, needsSound: true },
};
const SOUND_MIN = 0.12;

// Destello rojo: velocidad (unidades del cerebro por segundo), largo de la estela y radio de lo que enciende a su paso.
const SPARK_SPEED = 2.1;
const SPARK_TRAIL = 34;
const SPARK_STEP = 0.024;
const SPARK_FADE_S = 0.45;
// Rojo de la interfaz roja (theme.ts, tema «rojo»): el mismo para el destello y para el cerebro en estado de error.
const RED_AC = '#ff3347';
const RED_HI = '#ffb0b8';
// Encendido: duración, vueltas y brillo en espera.
const BOOT_MS = 2600;
const BOOT_TURNS = 3;
const STANDBY = 0.13;
const ALARM_MS = 1400;

const easeOutCubic = (u: number) => 1 - Math.pow(1 - u, 3);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Vecinos de cada nodo (formato CSR) a partir de la lista de conexiones (pares de índices). */
export function buildAdjacency(count: number, edges: ArrayLike<number>): { start: Uint32Array; list: Uint32Array } {
  const deg = new Uint32Array(count + 1);
  for (let i = 0; i < edges.length; i++) {
    const k = at(edges, i) + 1;
    deg[k] = (deg[k] as number) + 1;
  }
  for (let i = 0; i < count; i++) deg[i + 1] = (deg[i + 1] as number) + (deg[i] as number);
  const fill = deg.slice(0, count);
  const list = new Uint32Array(edges.length);
  for (let i = 0; i < edges.length; i += 2) {
    const a = at(edges, i);
    const b = at(edges, i + 1);
    const ia = fill[a] as number;
    list[ia] = b;
    fill[a] = ia + 1;
    const ib = fill[b] as number;
    list[ib] = a;
    fill[b] = ib + 1;
  }
  return { start: deg, list };
}

/**
 * Camino del destello: de un extremo del cerebro al opuesto y de ahí a un tercer punto lejano, saltando de
 * vecino en vecino (siempre hacia el objetivo, con algo de azar para que no sea una recta). Devuelve índices de nodo.
 */
export function sparkPath(pos: ArrayLike<number>, count: number, adj: { start: Uint32Array; list: Uint32Array }, rnd: () => number = Math.random): number[] {
  if (count < 2) return [];
  const p = (i: number, c: number) => at(pos, i * 3 + c);
  const dist2 = (a: number, b: number) => (p(a, 0) - p(b, 0)) ** 2 + (p(a, 1) - p(b, 1)) ** 2 + (p(a, 2) - p(b, 2)) ** 2;
  const extreme = (dx: number, dy: number, dz: number) => {
    let best = 0;
    let bv = -Infinity;
    for (let i = 0; i < count; i++) {
      const v = p(i, 0) * dx + p(i, 1) * dy + p(i, 2) * dz + rnd() * 0.08;
      if (v > bv) {
        bv = v;
        best = i;
      }
    }
    return best;
  };
  const th = rnd() * Math.PI * 2;
  const dx = Math.cos(th);
  const dz = Math.sin(th);
  const dy = (rnd() - 0.5) * 0.6;
  const a = extreme(-dx, -dy, -dz);
  const b = extreme(dx, dy, dz);
  const c = extreme(-dz, rnd() - 0.5, dx);
  const path = [a];
  const seen = new Set<number>([a]);
  for (const goal of [b, c]) {
    let cur = path[path.length - 1] as number;
    for (let steps = 0; steps < 900 && cur !== goal; steps++) {
      const s0 = adj.start[cur] as number;
      const s1 = adj.start[cur + 1] as number;
      let best = -1;
      let bd = Infinity;
      for (let k = s0; k < s1; k++) {
        const nb = adj.list[k] as number;
        if (seen.has(nb)) continue;
        const d = dist2(nb, goal) * (0.82 + rnd() * 0.36);
        if (d < bd) {
          bd = d;
          best = nb;
        }
      }
      if (best < 0) break;
      seen.add(best);
      path.push(best);
      cur = best;
      if (dist2(cur, goal) < 0.0036) break;
    }
  }
  return path;
}

const at = (a: ArrayLike<number>, i: number): number => a[i] as number;

/** '#rrggbb' -> componentes 0-1 sin conversion de espacio de color (los shaders escriben el valor tal cual). */
function hexInto(hex: string, out: THREE.Vector3): THREE.Vector3 {
  const n = parseInt(hex.slice(1), 16);
  return out.set(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

const COMMON = /* glsl */ `
uniform float uTime, uP, uD, uScale, uMR, uPower, uSparkOn;
uniform vec2 uMouse, uRes;
uniform vec3 uAc, uHi, uSpark;
const vec3 RED_HI = vec3(1.0, 0.69, 0.72);
const vec3 RED_AC = vec3(1.0, 0.2, 0.28);
float sparkNear(vec3 p) {
  return uSparkOn * max(0.0, 1.0 - length(p - uSpark) / 0.2);
}
float near01(vec4 mv) {
  return 1.0 - clamp((1.0 - (mv.z + uD)) * 0.5, 0.0, 1.0);
}
`;

const NODES_VS = /* glsl */ `
${COMMON}
attribute float aBright;
attribute float aKind;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec4 cp = projectionMatrix * mv;
  float nr = near01(mv);
  float a = (0.2 + 0.8 * nr) * aBright;
  float w = 0.0;
  if (uP >= 0.0 && abs(length(position) - uP * 1.3) < 0.07) w = 1.0 - uP;
  float m = 0.0;
  if (w <= 0.0 && nr > 0.35) {
    vec2 sp = (cp.xy / cp.w * 0.5 + 0.5) * uRes;
    m = max(0.0, 1.0 - length(sp - uMouse) / uMR) * 0.9;
  }
  float b = max(w, m);
  vec3 base = mix(uAc, uHi, a * a);
  float s = (0.9 + 1.9 * nr) * (aKind > 0.5 ? 0.8 : 1.0);
  vColor = mix(base, vec3(1.0), b > 0.0 ? 0.25 + 0.75 * b : 0.0);
  vAlpha = max(0.16 + 0.84 * a, b > 0.0 ? 0.25 + 0.75 * b : 0.0) * uPower;
  if (b > 0.0) s = max(s, 2.2 + 2.4 * b);
  // A su paso, el destello enciende en rojo los nodos cercanos (aunque el cerebro esté en espera).
  float sp = sparkNear(position);
  if (sp > 0.0) {
    vColor = mix(vColor, mix(RED_AC, RED_HI, sp), min(1.0, sp * 1.6));
    vAlpha = max(vAlpha, 0.2 + 0.8 * sp);
    s = max(s, 1.6 + 3.2 * sp);
  }
  gl_PointSize = s * uScale * 1.5 * (0.55 + 0.45 * uPower);
  gl_Position = cp;
}
`;

const NODES_FS = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  gl_FragColor = vec4(vColor, smoothstep(1.0, 0.45, r) * vAlpha);
}
`;

/** Destello: nodos principales (HUB, titilan) y senales que viajan por las conexiones. */
const GLOW_VS = /* glsl */ `
${COMMON}
uniform float uTw;
#ifdef HUB
attribute float aPhase;
#endif
#ifdef SPARK
attribute float aFade;
#endif
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float nr = near01(mv);
#if defined(HUB)
  float tw = 0.55 + 0.45 * sin(uTw + aPhase);
  gl_PointSize = (7.0 + 13.0 * nr) * uScale * tw;
  vAlpha = (0.25 + 0.75 * nr) * tw * uPower;
#elif defined(SPARK)
  // Cabeza grande y brillante; la estela se afina y se apaga hacia atrás.
  float f = aFade * aFade;
  float head = aFade > 0.985 ? 1.0 : 0.0;
  gl_PointSize = ((5.0 + 9.0 * nr) * (0.35 + 0.95 * f) + head * (16.0 + 18.0 * nr)) * uScale;
  vAlpha = (0.45 + 0.55 * nr) * (0.15 + 0.85 * f) * uSparkOn;
#else
  gl_PointSize = (6.0 + 10.0 * nr) * uScale;
  vAlpha = (0.35 + 0.65 * nr) * uPower;
#endif
  gl_Position = projectionMatrix * mv;
}
`;

const GLOW_FS = /* glsl */ `
uniform vec3 uAc, uHi;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  vec3 c;
  float a;
  if (r < 0.18) {
    float t = r / 0.18;
    c = mix(vec3(1.0), uHi, t);
    a = mix(1.0, 0.9, t);
  } else if (r < 0.45) {
    float t = (r - 0.18) / 0.27;
    c = mix(uHi, uAc, t);
    a = mix(0.9, 0.35, t);
  } else {
    c = uAc;
    a = 0.35 * (1.0 - (r - 0.45) / 0.55);
  }
  gl_FragColor = vec4(c, a * vAlpha);
}
`;

const LINES_VS = /* glsl */ `
${COMMON}
uniform float uLong;
varying float vAlpha;
varying float vSp;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float sd = 1.0 - near01(mv);
  vSp = sparkNear(position);
  vAlpha = (uLong > 0.5 ? 0.07 : 0.06 + 0.28 * pow(1.0 - sd, 1.5)) * (0.35 + 0.65 * uPower) * uPower + vSp * 0.55;
  gl_Position = projectionMatrix * mv;
}
`;

const LINES_FS = /* glsl */ `
uniform vec3 uAc;
varying float vAlpha;
varying float vSp;
const vec3 RED_LINE = vec3(1.0, 0.25, 0.32);
void main() {
  gl_FragColor = vec4(mix(uAc, RED_LINE, min(1.0, vSp * 1.5)), vAlpha);
}
`;

export function BrainCore({ density = 1, pulseToken, onFps, theme, status, onStats, level, flashToken = 0, alarm = false, awake = true, paused = false }: BrainCoreProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pulseStart = useRef(-1e9);
  const lastToken = useRef(pulseToken);
  const onFpsRef = useRef(onFps);
  const onStatsRef = useRef(onStats);
  const themeRef = useRef(theme);
  const statusRef = useRef(status);
  const levelRef = useRef(level);
  const applyTheme = useRef<((t: AtlasTheme) => void) | null>(null);
  const [failed, setFailed] = useState(false);
  /** Sube al recuperarse el contexto WebGL perdido: vuelve a montar el núcleo. */
  const [gen, setGen] = useState(0);
  onFpsRef.current = onFps;
  onStatsRef.current = onStats;
  themeRef.current = theme;
  statusRef.current = status;
  levelRef.current = level;
  const alarmRef = useRef(alarm);
  alarmRef.current = alarm;
  const awakeRef = useRef(awake);
  awakeRef.current = awake;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  /** Reanuda el bucle de dibujo si estaba parado (lo rellena el efecto que monta la escena). */
  const resumeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!paused) resumeRef.current?.();
  }, [paused]);
  /** Destellos pedidos que aún no han salido (el bucle de dibujo los consume de uno en uno). */
  const sparkQueue = useRef(0);
  const lastFlash = useRef(flashToken);
  useEffect(() => {
    if (flashToken !== lastFlash.current) {
      lastFlash.current = flashToken;
      sparkQueue.current = Math.min(3, sparkQueue.current + 1);
    }
  }, [flashToken]);

  useEffect(() => {
    if (pulseToken !== lastToken.current) {
      lastToken.current = pulseToken;
      pulseStart.current = performance.now();
    }
  }, [pulseToken]);

  // Cambio de tema: solo uniformes, sin tocar la geometria. Tambien lanza la onda.
  const lastTheme = useRef(theme);
  useEffect(() => {
    applyTheme.current?.(theme);
    if (lastTheme.current !== theme) {
      lastTheme.current = theme;
      pulseStart.current = performance.now();
    }
  }, [theme]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setFailed(true);
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearAlpha(0);
    renderer.autoClear = false;
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block';
    host.appendChild(renderer.domElement);
    // Si la GPU pierde el contexto (la tele en reposo, reinicio del driver), se para y se vuelve a montar al recuperarlo.
    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
    };
    const onRestored = () => setGen((g) => g + 1);
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);
    /** Rectángulo del lienzo, actualizado al cambiar de tamaño (no en cada movimiento del ratón). */
    let rect = host.getBoundingClientRect();

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(33, 1, 0.1, 20);
    camera.position.set(0, 0, CAM_D);
    const overlay = new THREE.Scene();
    const ortho = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);

    const brain = generateBrain({ seed: 7, density });
    onStatsRef.current?.({ nodes: brain.count, links: brain.edges.length / 2 });
    const pos = brain.positions;
    const n = brain.count;

    const uni = {
      uTime: { value: 0 },
      uP: { value: -1 },
      uD: { value: CAM_D },
      uScale: { value: 1 },
      uMR: { value: MOUSE_R },
      uMouse: { value: new THREE.Vector2(-1e4, -1e4) },
      uRes: { value: new THREE.Vector2(1, 1) },
      uAc: { value: new THREE.Vector3() },
      uHi: { value: new THREE.Vector3() },
      uTw: { value: 0 },
      uPower: { value: awakeRef.current ? 1 : STANDBY },
      uSpark: { value: new THREE.Vector3(9, 9, 9) },
      uSparkOn: { value: 0 },
    };
    const root = new THREE.Group();
    root.position.y = LIFT;
    scene.add(root);
    const mat = (vs: string, fs: string, extra: Record<string, { value: number }> = {}, defines?: Record<string, number>) =>
      new THREE.ShaderMaterial({
        uniforms: { ...uni, ...extra },
        vertexShader: vs,
        fragmentShader: fs,
        defines,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      });

    // Nodos.
    const posAttr = new THREE.BufferAttribute(pos, 3);
    const base = new THREE.BufferGeometry();
    base.setAttribute('position', posAttr);
    base.setAttribute('aBright', new THREE.BufferAttribute(brain.bright, 1));
    base.setAttribute('aKind', new THREE.BufferAttribute(Float32Array.from(brain.groups), 1));
    const nodeMat = mat(NODES_VS, NODES_FS);

    // Conexiones locales y fibras largas (mas tenues), compartiendo posiciones.
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', posAttr);
    lineGeo.setIndex(new THREE.BufferAttribute(brain.edges.slice(0, brain.local), 1));
    const longGeo = new THREE.BufferGeometry();
    longGeo.setAttribute('position', posAttr);
    longGeo.setIndex(new THREE.BufferAttribute(brain.edges.slice(brain.local), 1));
    const lineMat = mat(LINES_VS, LINES_FS, { uLong: { value: 0 } });
    const longMat = mat(LINES_VS, LINES_FS, { uLong: { value: 1 } });
    root.add(new THREE.LineSegments(lineGeo, lineMat));
    root.add(new THREE.LineSegments(longGeo, longMat));
    root.add(new THREE.Points(base, nodeMat));

    // Nodos principales: titilan.
    const hubPos = new Float32Array(brain.hubs.length * 3);
    const hubPhase = new Float32Array(brain.hubs.length);
    brain.hubs.forEach((h, i) => {
      hubPos.set(pos.subarray(h * 3, h * 3 + 3), i * 3);
      hubPhase[i] = h;
    });
    const hubGeo = new THREE.BufferGeometry();
    hubGeo.setAttribute('position', new THREE.BufferAttribute(hubPos, 3));
    hubGeo.setAttribute('aPhase', new THREE.BufferAttribute(hubPhase, 1));
    const hubMat = mat(GLOW_VS, GLOW_FS, {}, { HUB: 1 });
    root.add(new THREE.Points(hubGeo, hubMat));

    // Senales que recorren conexiones y fibras largas.
    const sigPos = new Float32Array(SIGNALS * 3);
    const sigEdge = new Uint32Array(SIGNALS);
    const sigU = new Float32Array(SIGNALS);
    const sigSpeed = new Float32Array(SIGNALS);
    const edgeCount = brain.edges.length / 2;
    for (let i = 0; i < SIGNALS; i++) {
      sigEdge[i] = Math.floor(Math.random() * edgeCount);
      sigU[i] = Math.random();
      sigSpeed[i] = 0.8 + Math.random() * 1.4;
    }
    const sigGeo = new THREE.BufferGeometry();
    const sigAttr = new THREE.BufferAttribute(sigPos, 3);
    sigAttr.setUsage(THREE.DynamicDrawUsage);
    sigGeo.setAttribute('position', sigAttr);
    const sigMat = mat(GLOW_VS, GLOW_FS);
    const sigPoints = new THREE.Points(sigGeo, sigMat);
    sigPoints.frustumCulled = false;
    root.add(sigPoints);

    // Destello rojo: cabeza + estela de puntos que siguen el camino por las conexiones.
    const adj = buildAdjacency(n, brain.edges);
    const sparkPos = new Float32Array(SPARK_TRAIL * 3);
    const sparkFade = new Float32Array(SPARK_TRAIL);
    for (let i = 0; i < SPARK_TRAIL; i++) sparkFade[i] = 1 - i / (SPARK_TRAIL - 1);
    const sparkGeo = new THREE.BufferGeometry();
    const sparkAttr = new THREE.BufferAttribute(sparkPos, 3);
    sparkAttr.setUsage(THREE.DynamicDrawUsage);
    sparkGeo.setAttribute('position', sparkAttr);
    sparkGeo.setAttribute('aFade', new THREE.BufferAttribute(sparkFade, 1));
    const sparkMat = mat(GLOW_VS, GLOW_FS, {}, { SPARK: 1 });
    // Colores propios (rojo) sin tocar los del tema: uniformes separados para este material.
    sparkMat.uniforms.uAc = { value: hexInto(RED_AC, new THREE.Vector3()) };
    sparkMat.uniforms.uHi = { value: hexInto(RED_HI, new THREE.Vector3()) };
    const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    sparkPoints.frustumCulled = false;
    sparkPoints.visible = false;
    root.add(sparkPoints);
    /** Destello en curso: nodos del camino, distancia acumulada y momento de salida. */
    let spark: { path: number[]; cum: Float32Array; total: number; t0: number; thenRed: boolean } | null = null;
    const launchSpark = (now: number, thenRed: boolean) => {
      const path = sparkPath(pos, n, adj);
      if (path.length < 2) return false;
      const cum = new Float32Array(path.length);
      for (let i = 1; i < path.length; i++) {
        const a = (path[i - 1] as number) * 3;
        const b = (path[i] as number) * 3;
        cum[i] = (cum[i - 1] as number) + Math.hypot(at(pos, a) - at(pos, b), at(pos, a + 1) - at(pos, b + 1), at(pos, a + 2) - at(pos, b + 2));
      }
      spark = { path, cum, total: cum[path.length - 1] as number, t0: now, thenRed };
      sparkPoints.visible = true;
      return true;
    };
    /** Punto del camino a la distancia d (interpolado entre nodos). */
    const pathPoint = (sk: { path: number[]; cum: Float32Array }, d: number, out: Float32Array, o: number) => {
      const { path, cum } = sk;
      let lo = 0;
      let hi = path.length - 1;
      if (d <= 0) lo = hi = 0;
      else if (d >= (cum[hi] as number)) lo = hi;
      else {
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if ((cum[mid] as number) <= d) lo = mid;
          else hi = mid;
        }
      }
      const a = (path[lo] as number) * 3;
      const b = (path[hi] as number) * 3;
      const span = (cum[hi] as number) - (cum[lo] as number);
      const u = span > 0 ? (d - (cum[lo] as number)) / span : 0;
      for (let c = 0; c < 3; c++) out[o + c] = at(pos, a + c) + (at(pos, b + c) - at(pos, a + c)) * u;
    };

    // Aro de la onda.
    const ringGeo = new THREE.RingGeometry(0.995, 1, 160);
    const ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = LIFT;
    ring.visible = false;
    scene.add(ring);

    // Lineas finas del cursor a los nodos encendidos (en pixeles del lienzo).
    const curPos = new Float32Array(MAX_CURSOR_LINES * 6);
    const curAttr = new THREE.BufferAttribute(curPos, 3);
    curAttr.setUsage(THREE.DynamicDrawUsage);
    const curGeo = new THREE.BufferGeometry();
    curGeo.setAttribute('position', curAttr);
    curGeo.setDrawRange(0, 0);
    const curMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
    const curLines = new THREE.LineSegments(curGeo, curMat);
    curLines.frustumCulled = false;
    overlay.add(curLines);

    // Colores del tema y del rojo de error; cada fotograma se mezclan según el estado de alarma.
    const themeAc = new THREE.Vector3();
    const themeHi = new THREE.Vector3();
    const redAc = hexInto(RED_AC, new THREE.Vector3());
    const redHi = hexInto(RED_HI, new THREE.Vector3());
    let alarmMix = 0;
    const paint = (k: number) => {
      uni.uAc.value.lerpVectors(themeAc, redAc, k);
      const hi = uni.uHi.value.lerpVectors(themeHi, redHi, k);
      ringMat.color.setRGB(hi.x, hi.y, hi.z, THREE.SRGBColorSpace);
      curMat.color.setRGB(hi.x, hi.y, hi.z, THREE.SRGBColorSpace);
    };
    applyTheme.current = (t: AtlasTheme) => {
      const p = THEMES[t];
      hexInto(p.ac, themeAc);
      hexInto(p.hi, themeHi);
      paint(alarmMix);
    };
    applyTheme.current(themeRef.current);

    let W = 1;
    let H = 1;
    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      W = w * dpr;
      H = h * dpr;
      camera.aspect = w / h;
      const tanHalf = HALF_VIEW / CAM_D;
      camera.fov = (2 * Math.atan(w >= h ? tanHalf : tanHalf / camera.aspect) * 180) / Math.PI;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      ortho.right = W;
      ortho.top = H;
      ortho.updateProjectionMatrix();
      uni.uRes.value.set(W, H);
      uni.uScale.value = Math.min(W, H) / 840;
      uni.uMR.value = MOUSE_R * uni.uScale.value;
      rect = host.getBoundingClientRect();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // Raton: posicion en la ventana (para el giro) y en el lienzo (para encender nodos).
    const mouse = { x: 0.5, y: 0.5, cx: -1e4, cy: -1e4 };
    const onMove = (e: PointerEvent) => {
      mouse.x = e.clientX / window.innerWidth;
      mouse.y = e.clientY / window.innerHeight;
      mouse.cx = (e.clientX - rect.left) * dpr;
      mouse.cy = (rect.height - (e.clientY - rect.top)) * dpr;
    };
    const onOut = (e: PointerEvent) => {
      if (!e.relatedTarget) mouse.cx = mouse.cy = -1e4;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerout', onOut);

    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const mvp = new THREE.Matrix4();
    const mvm = new THREE.Matrix4();
    let raf = 0;
    let last = performance.now();
    let t = 0;
    let yawM = 0;
    let pitM = 0;
    let lvl = 0;
    let frames = 0;
    let fpsAt = last;
    // Alarma: 0 = color del tema, 1 = rojo. `redGoal` cambia al acabar el destello (entrar) o al resolverse (salir).
    let redGoal = 0;
    let redFrom = 0;
    let redAt = -1e9;
    let wasAlarm = false;
    // Encendido: power va de STANDBY a 1; el giro extra solo durante el arranque.
    let wasAwake = awakeRef.current;
    let bootAt = -1e9;
    let power = wasAwake ? 1 : STANDBY;
    let spinExtra = 0;
    const frame = (now: number) => {
      if (pausedRef.current) {
        // Congelado: el bucle se para del todo y el lienzo conserva el último fotograma; `resumeRef` lo reanuda.
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      const S = STATE[statusRef.current] ?? STATE.idle;
      const sound = levelRef.current?.current ?? 0;
      lvl += (sound - lvl) * Math.min(1, dt * 12);
      uni.uTime.value = t;
      uni.uTw.value += dt * 1.6 * S.speed;

      // Encendido / espera.
      const isAwake = awakeRef.current;
      if (isAwake && !wasAwake) bootAt = now;
      wasAwake = isAwake;
      const bu = (now - bootAt) / BOOT_MS;
      const booting = isAwake && bu >= 0 && bu < 1;
      if (booting) {
        // Parpadeo de arranque al principio, luego sube suave; el giro empieza muy rápido y frena hasta pararse.
        const base = STANDBY + (1 - STANDBY) * smooth(0.05, 0.8, bu);
        const flicker = bu < 0.28 && Math.random() < 0.22 ? 0.45 : 1;
        power = base * flicker;
        spinExtra = calm ? 0 : -Math.PI * 2 * BOOT_TURNS * (1 - easeOutCubic(bu));
        if (bu > 0.93 && pulseStart.current < bootAt) pulseStart.current = now;
      } else {
        spinExtra = 0;
        const target = isAwake ? 1 : STANDBY * (0.75 + 0.35 * Math.sin(t * 1.4));
        power += (target - power) * Math.min(1, dt * (isAwake ? 6 : 2.5));
      }
      uni.uPower.value = power;

      // Destellos: uno detrás de otro. Un fallo nuevo lanza el suyo y al acabar deja el cerebro en rojo.
      const isAlarm = alarmRef.current;
      if (isAlarm && !wasAlarm) {
        if (spark) spark.thenRed = true;
        else if (!launchSpark(now, true)) redGoal = 1;
      }
      if (!isAlarm && wasAlarm) {
        if (spark) spark.thenRed = false;
        redFrom = alarmMix;
        redGoal = 0;
        redAt = now;
        pulseStart.current = now;
      }
      wasAlarm = isAlarm;
      if (!spark && sparkQueue.current > 0) {
        sparkQueue.current--;
        launchSpark(now, false);
      }
      if (spark) {
        const el = (now - spark.t0) / 1000;
        const headD = el * SPARK_SPEED;
        const fadeOut = headD > spark.total ? Math.max(0, 1 - (headD - spark.total) / (SPARK_SPEED * SPARK_FADE_S)) : 1;
        const fadeIn = Math.min(1, el / 0.12);
        uni.uSparkOn.value = fadeIn * fadeOut;
        for (let k = 0; k < SPARK_TRAIL; k++) pathPoint(spark, Math.min(spark.total, headD) - k * SPARK_STEP, sparkPos, k * 3);
        sparkAttr.needsUpdate = true;
        uni.uSpark.value.set(at(sparkPos, 0), at(sparkPos, 1), at(sparkPos, 2));
        if (fadeOut <= 0) {
          if (spark.thenRed && alarmRef.current) {
            redFrom = alarmMix;
            redGoal = 1;
            redAt = now;
            pulseStart.current = now;
          }
          spark = null;
          sparkPoints.visible = false;
          uni.uSparkOn.value = 0;
        }
      }
      // Paso a rojo (o vuelta al tema) en ALARM_MS; en rojo, un latido lento para que se note también en el tema rojo.
      const ru = Math.min(1, Math.max(0, (now - redAt) / ALARM_MS));
      alarmMix = redFrom + (redGoal - redFrom) * smooth(0, 1, ru);
      paint(redGoal > 0 && ru >= 1 ? 0.88 + 0.12 * Math.sin(t * 2.1) : alarmMix);

      // Onda periodica segun el estado; al escuchar y hablar solo si hay sonido real.
      if (power > 0.6 && now - pulseStart.current > S.every && (!S.needsSound || sound > SOUND_MIN)) pulseStart.current = now;
      const p = (now - pulseStart.current) / PULSE_MS;
      const on = p >= 0 && p <= 1;
      uni.uP.value = on ? p : -1;
      ring.visible = on;
      if (on) {
        const s = p * 1.3 * 0.95 * root.scale.x;
        ring.scale.set(s, s, 1);
        ringMat.opacity = (1 - p) * 0.55;
      }

      // Giro: automatico (+-0,5 rad en ~35 s) y seguimiento suavizado del raton. Nada con reducir movimiento.
      if (!calm) {
        const k = 1 - Math.pow(0.95, dt * 60);
        yawM += ((mouse.x - 0.5) * 0.7 - yawM) * k;
        pitM += ((mouse.y - 0.5) * 0.35 - pitM) * k;
      }
      root.rotation.y = 1.12 + (calm ? 0 : 0.5 * Math.sin(t * 0.18)) + yawM + spinExtra;
      root.rotation.x = 0.2 + pitM;
      const sc = (1 + S.breathe * lvl) * (booting ? 0.9 + 0.1 * easeOutCubic(bu) : 1);
      root.scale.set(sc, sc, sc);

      // Senales.
      for (let i = 0; i < SIGNALS; i++) {
        let u = at(sigU, i) + dt * at(sigSpeed, i) * S.speed;
        if (u > 1) {
          u = 0;
          sigEdge[i] = Math.floor(Math.random() * edgeCount);
        }
        sigU[i] = u;
        const e = at(sigEdge, i) * 2;
        const a = at(brain.edges, e) * 3;
        const b = at(brain.edges, e + 1) * 3;
        for (let c = 0; c < 3; c++) sigPos[i * 3 + c] = at(pos, a + c) + (at(pos, b + c) - at(pos, a + c)) * u;
      }
      sigAttr.needsUpdate = true;

      // Lineas del cursor: solo si esta sobre el lienzo y no pasa la onda.
      let lines = 0;
      const mR = uni.uMR.value;
      if (!on && power > 0.6 && mouse.cx > -mR && mouse.cx < W + mR && mouse.cy > -mR && mouse.cy < H + mR) {
        root.updateMatrixWorld();
        mvm.multiplyMatrices(camera.matrixWorldInverse, root.matrixWorld);
        mvp.multiplyMatrices(camera.projectionMatrix, mvm);
        const m = mvp.elements;
        const v = mvm.elements;
        let hits = 0;
        for (let i = 0; i < n && lines < MAX_CURSOR_LINES; i++) {
          const x = at(pos, i * 3), y = at(pos, i * 3 + 1), z = at(pos, i * 3 + 2);
          const cw = at(m, 3) * x + at(m, 7) * y + at(m, 11) * z + at(m, 15);
          const sx = ((at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12)) / cw * 0.5 + 0.5) * W;
          if (Math.abs(sx - mouse.cx) >= mR) continue;
          const sy = ((at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13)) / cw * 0.5 + 0.5) * H;
          if (Math.abs(sy - mouse.cy) >= mR) continue;
          const vz = at(v, 2) * x + at(v, 6) * y + at(v, 10) * z + at(v, 14);
          const near = 1 - Math.min(1, Math.max(0, (1 - (vz + CAM_D)) / 2));
          if (near <= 0.35 || Math.hypot(sx - mouse.cx, sy - mouse.cy) >= mR) continue;
          if (hits++ % 3 !== 0) continue;
          const o = lines * 6;
          curPos[o] = mouse.cx;
          curPos[o + 1] = mouse.cy;
          curPos[o + 2] = 0;
          curPos[o + 3] = sx;
          curPos[o + 4] = sy;
          curPos[o + 5] = 0;
          lines++;
        }
        curAttr.needsUpdate = true;
      }
      curGeo.setDrawRange(0, lines * 2);
      uni.uMouse.value.set(mouse.cx, mouse.cy);

      renderer.clear();
      renderer.render(scene, camera);
      if (lines > 0) renderer.render(overlay, ortho);
      frames++;
      if (now - fpsAt >= 1000) {
        onFpsRef.current?.(Math.round((frames * 1000) / (now - fpsAt)));
        frames = 0;
        fpsAt = now;
      }
    };
    raf = requestAnimationFrame(frame);
    resumeRef.current = () => {
      if (raf) return;
      last = performance.now(); // sin salto de tiempo al volver
      raf = requestAnimationFrame(frame);
    };

    return () => {
      resumeRef.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerout', onOut);
      applyTheme.current = null;
      for (const g of [base, lineGeo, longGeo, hubGeo, sigGeo, sparkGeo, ringGeo, curGeo]) g.dispose();
      for (const m of [nodeMat, lineMat, longMat, hubMat, sigMat, sparkMat, ringMat, curMat]) m.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      renderer.forceContextLoss();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [density, gen]);

  return (
    <div ref={hostRef} className="at-core-canvas">
      {failed && <p className="at-core-fail">No se pudo iniciar el núcleo 3D (WebGL no disponible).</p>}
    </div>
  );
}
