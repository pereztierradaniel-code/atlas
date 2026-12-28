// businessOS · núcleo 3D: esfera de nodos con ondas, núcleo de energía, polvo, suelo con reflejo,
// oficinas holográficas unidas por arcos con haces de partículas, y cámara que hace zoom con amortiguación.
// Todo con ShaderMaterial propio + UnrealBloomPass; si la GPU no llega a ~50 fps, baja la resolución y quita el bloom.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { WorkerStatus } from '@shared/oficina';
import { THEMES, type AtlasTheme } from '../theme';
import { actividadOficina, arcoOficina, aristasVecinas, esferaFibonacci, posicionesOficinas, tonoEstado, type Tono, type Vec3 } from './escena';

export interface OficinaEscena {
  id: string;
  agentes: { id: string; estado: WorkerStatus }[];
}

/** Proyección en pantalla (px CSS) que se entrega en cada fotograma para colocar etiquetas HTML. */
export interface Proyeccion {
  nucleo: { x: number; y: number; r: number };
  oficinas: Map<string, { x: number; y: number; r: number }>;
}

export interface BusinessCoreProps {
  theme: AtlasTheme;
  /** false = el bucle de dibujo se para (Atlas está delante). */
  activo: boolean;
  oficinas: OficinaEscena[];
  seleccion: string | null;
  onSeleccion: (id: string | null) => void;
  /** Cada cambio vuelve a ensamblar la esfera (entrada coreografiada). */
  entrada: number;
  /** Centro de la esfera en la pantalla (fracciones del ancho y del alto). */
  centro?: { x: number; y: number };
  onFrame?: (p: Proyeccion) => void;
  onFps?: (fps: number) => void;
}

const R = 1.25;
const N_NODOS = 620;
const N_POLVO = 1100;
const PARTICULAS = 42;
const SUELO = -1.65;
const CAM_BASE = new THREE.Vector3(0, 1.0, 7.4);
const MIRA_BASE = new THREE.Vector3(0, -0.12, 0);

// ───────── Shaders ─────────
const ONDAS = /* glsl */ `
uniform vec4 uWaves[3];
float onda(vec3 n) {
  float banda = (n.y - mix(-1.5, 1.5, fract(uTime * 0.085))) * 8.0;
  float w = exp(-banda * banda) * 0.3;
  for (int i = 0; i < 3; i++) {
    float age = uTime - uWaves[i].w;
    if (age > 0.0 && age < 3.2) {
      float ang = acos(clamp(dot(n, uWaves[i].xyz), -1.0, 1.0));
      float d = ang - age * 1.45;
      w += exp(-d * d * 22.0) * (1.0 - age / 3.2);
    }
  }
  return w;
}`;

const NODOS_VS = /* glsl */ `
attribute float aSeed;
uniform float uTime, uAssemble, uScale, uMirror, uFloor, uDim;
${ONDAS}
varying float vB; varying float vRim; varying float vTw; varying float vWave; varying float vFade;
void main() {
  vec3 n = normalize(position);
  float a = clamp(uAssemble * 1.5 - aSeed * 0.5, 0.0, 1.0);
  a = 1.0 - pow(1.0 - a, 3.0);
  vec3 lejos = n * (3.4 + aSeed * 3.2) + vec3(sin(aSeed * 41.0), cos(aSeed * 23.0), sin(aSeed * 17.0)) * 0.9;
  vec3 p = mix(lejos, position, a);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  if (uMirror > 0.5) wp.y = 2.0 * uFloor - wp.y;
  vec4 mv = viewMatrix * wp;
  vec3 nv = normalize((viewMatrix * vec4(normalize((modelMatrix * vec4(position, 0.0)).xyz), 0.0)).xyz);
  float facing = dot(nv, normalize(-mv.xyz));
  vRim = pow(1.0 - abs(facing), 3.0);
  float depth = smoothstep(-0.85, 0.9, facing);
  vWave = onda(n);
  vTw = 0.5 + 0.5 * sin(uTime * (0.9 + aSeed * 2.8) + aSeed * 63.0);
  vB = (0.3 + 0.7 * depth) * a * uDim;
  vFade = uMirror > 0.5 ? 0.28 * smoothstep(uFloor - 2.4, uFloor - 0.35, wp.y) : 1.0;
  float hub = step(0.86, aSeed);
  float size = (1.5 + 2.6 * depth + 1.6 * vRim + 3.2 * vWave + hub * (1.4 + 1.6 * vTw)) * uScale;
  gl_PointSize = min(size * (7.0 / -mv.z), 16.0 * uScale);
  gl_Position = projectionMatrix * mv;
}`;

const NODOS_FS = /* glsl */ `
uniform vec3 uAc, uHi;
varying float vB; varying float vRim; varying float vTw; varying float vWave; varying float vFade;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = smoothstep(0.42, 0.0, d);
  float halo = pow(1.0 - d, 2.4) * 0.55;
  vec3 col = mix(uAc, uHi, clamp(0.35 + vRim + vWave * 0.8 + core * 0.4, 0.0, 1.0));
  col = mix(col, vec3(1.0), clamp(vWave * core * 0.6, 0.0, 1.0));
  float a = (core + halo) * (vB * (0.75 + 0.45 * vTw) + vRim * 0.7 * vB + vWave * 1.3) * vFade;
  gl_FragColor = vec4(col, a);
}`;

const LINEAS_VS = /* glsl */ `
uniform float uTime, uDim;
${ONDAS}
varying float vB; varying float vWave;
void main() {
  vec3 n = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 nv = normalize(normalMatrix * n);
  float facing = dot(nv, normalize(-mv.xyz));
  vB = (0.12 + 0.88 * smoothstep(-0.8, 0.9, facing)) * uDim;
  vWave = onda(n);
  gl_Position = projectionMatrix * mv;
}`;

const LINEAS_FS = /* glsl */ `
uniform vec3 uAc, uHi;
uniform float uAssemble;
varying float vB; varying float vWave;
void main() {
  float on = smoothstep(0.55, 1.0, uAssemble);
  vec3 col = mix(uAc, uHi, clamp(vWave * 1.4, 0.0, 1.0));
  gl_FragColor = vec4(col, (0.3 * vB + vWave * 0.95) * on);
}`;

const ICOS_FS = /* glsl */ `
uniform vec3 uAc;
uniform float uAssemble, uDim;
varying float vB; varying float vWave;
void main() { gl_FragColor = vec4(uAc, (0.10 + 0.12 * vB) * uAssemble * uDim); }`;

const ENERGIA_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const ENERGIA_FS = /* glsl */ `
uniform vec3 uAc, uHi;
uniform float uTime, uAssemble, uDim, uBeat;
varying vec2 vUv;
void main() {
  vec2 c = vUv - 0.5;
  float d = length(c) * 2.0;
  float ang = atan(c.y, c.x);
  float latido = pow(0.5 + 0.5 * sin(uTime * 1.7), 4.0) + uBeat;
  float fil = 0.5 + 0.5 * sin(ang * 7.0 + uTime * 1.3 + sin(ang * 3.0 - uTime) * 1.5);
  float nucleo = exp(-d * d * 70.0) * (0.85 + latido * 0.55);
  float cuerpo = exp(-d * d * 10.0) * (0.13 + fil * 0.07);
  float halo = exp(-d * d * 2.4) * 0.05;
  float ph = fract(uTime * 0.32);
  float anillo = exp(-pow((d - ph * 0.95) * 16.0, 2.0)) * (1.0 - ph) * 0.22;
  vec3 col = mix(uAc, uHi, clamp(nucleo * 0.9 + fil * 0.2, 0.0, 1.0));
  col = mix(col, vec3(1.0), clamp(nucleo * 0.55, 0.0, 1.0));
  float a = (nucleo + cuerpo + halo + anillo) * smoothstep(1.0, 0.7, d) * uAssemble * mix(0.3, 1.0, uDim);
  gl_FragColor = vec4(col, a);
}`;

const POLVO_VS = /* glsl */ `
attribute float aSeed;
uniform float uTime, uScale, uAssemble;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float tw = 0.5 + 0.5 * sin(uTime * (0.4 + aSeed * 1.3) + aSeed * 90.0);
  vA = (0.12 + 0.4 * tw) * smoothstep(14.0, 5.0, -mv.z) * uAssemble;
  gl_PointSize = min((1.0 + aSeed * 1.8) * uScale * (6.0 / -mv.z), 5.0 * uScale);
  gl_Position = projectionMatrix * mv;
}`;

const POLVO_FS = /* glsl */ `
uniform vec3 uHi;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  gl_FragColor = vec4(uHi, pow(1.0 - d, 2.0) * vA);
}`;

const SUELO_VS = /* glsl */ `
varying vec3 vW;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const SUELO_FS = /* glsl */ `
uniform vec3 uAc, uHi;
uniform float uTime, uAssemble;
varying vec3 vW;
float rejilla(vec2 p, float paso) {
  vec2 g = abs(fract(p / paso - 0.5) - 0.5) / fwidth(p / paso);
  return 1.0 - min(min(g.x, g.y), 1.0);
}
void main() {
  vec2 p = vW.xz;
  float r = length(p);
  float fade = exp(-r * r / 26.0);
  float g = rejilla(p, 0.5) * 0.5 + rejilla(p, 2.0) * 0.5;
  float aro = 1.0 - min(abs(fract(r / 0.8 - 0.5) - 0.5) / fwidth(r / 0.8), 1.0);
  float gajo = atan(p.y, p.x) / 6.2831853 * 24.0;
  float radio = (1.0 - min(abs(fract(gajo - 0.5) - 0.5) * 6.2831853 * r / 24.0 / fwidth(r), 1.0)) * step(1.6, r) * step(r, 2.4);
  g += (aro * 0.9 + radio * 0.8) * smoothstep(4.6, 1.2, r);
  float charco = exp(-r * r / 1.4) * 0.11;
  float ph = fract(uTime * 0.12);
  float onda = exp(-pow((r - ph * 7.0) * 2.4, 2.0)) * (1.0 - ph) * 0.5;
  vec3 col = mix(uAc, uHi, charco);
  float a = (g * (0.16 + onda) + charco) * fade * uAssemble;
  gl_FragColor = vec4(col, a);
}`;

const ANILLO_VS = /* glsl */ `
attribute float aU;
uniform float uTime, uVel, uDim;
varying float vU; varying float vB;
void main() {
  vU = aU;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 nv = normalize(normalMatrix * normalize(position));
  vB = 0.25 + 0.75 * smoothstep(-0.6, 0.6, dot(nv, normalize(-mv.xyz)));
  vB *= uDim;
  gl_Position = projectionMatrix * mv;
}`;

const ANILLO_FS = /* glsl */ `
uniform vec3 uAc, uHi;
uniform float uTime, uVel, uOp, uDash, uAssemble;
varying float vU; varying float vB;
void main() {
  float dash = uDash > 0.0 ? step(0.45, fract(vU * uDash)) : 1.0;
  float h = fract(vU - uTime * uVel);
  float cabeza = pow(h, 18.0) * 0.75;
  vec3 col = mix(uAc, uHi, cabeza);
  gl_FragColor = vec4(col, (uOp * dash + cabeza) * vB * uAssemble);
}`;

const ARCO_VS = /* glsl */ `
attribute float aU;
varying float vU;
void main() { vU = aU; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const ARCO_FS = /* glsl */ `
uniform vec3 uAc, uHi;
uniform float uFlow, uHot, uShow;
varying float vU;
void main() {
  float base = 0.5 + 0.3 * uHot;
  float pulso = pow(0.5 + 0.5 * sin((vU - uFlow * 2.2) * 18.0), 8.0) * (0.55 + 0.6 * uHot);
  float puntas = smoothstep(0.0, 0.08, vU) * smoothstep(1.0, 0.9, vU);
  gl_FragColor = vec4(mix(uAc, uHi, pulso), (base + pulso) * puntas * uShow);
}`;

const HAZ_VS = /* glsl */ `
attribute float aU0;
attribute float aDir;
attribute float aSeed;
uniform vec3 uA, uC, uB;
uniform float uFlow, uScale, uHot, uShow;
varying float vA; varying float vIn;
void main() {
  float u = fract(aU0 + uFlow * (0.75 + aSeed * 0.5));
  if (aDir < 0.0) u = 1.0 - u;
  float k = 1.0 - u;
  vec3 p = k * k * uA + 2.0 * k * u * uC + u * u * uB;
  p += vec3(sin(aSeed * 50.0 + u * 9.0), cos(aSeed * 31.0 + u * 7.0), sin(aSeed * 13.0 + u * 11.0)) * 0.025;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vA = sin(3.14159 * u) * (0.8 + 0.4 * uHot) * uShow;
  vIn = step(aDir, 0.0);
  gl_PointSize = min((3.6 + aSeed * 2.8 + uHot * 1.4) * uScale * (7.0 / -mv.z), 10.0 * uScale);
  gl_Position = projectionMatrix * mv;
}`;

const HAZ_FS = /* glsl */ `
uniform vec3 uHi, uOk;
varying float vA; varying float vIn;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  vec3 col = mix(uHi, uOk, vIn);
  float c = smoothstep(0.5, 0.0, d) + pow(1.0 - d, 2.0) * 0.5;
  gl_FragColor = vec4(mix(col, vec3(1.0), smoothstep(0.3, 0.0, d) * 0.6), c * vA);
}`;

const HEX_VS = /* glsl */ `
varying vec2 vP;
void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const HEX_FS = /* glsl */ `
uniform vec3 uAc, uHi;
uniform float uTime, uHot, uShow;
varying vec2 vP;
float hexd(vec2 p) { p = abs(p); return max(dot(p, vec2(0.8660254, 0.5)), p.y); }
void main() {
  float h = hexd(vP) / 0.3464;
  float borde = smoothstep(0.86, 1.0, h) * smoothstep(1.02, 0.98, h);
  float lleno = (1.0 - h) * 0.22;
  float scan = pow(0.5 + 0.5 * sin(vP.y * 60.0 - uTime * 3.0), 12.0) * 0.12;
  float ph = fract(uTime * 0.45);
  float pulso = exp(-pow((h - ph) * 9.0, 2.0)) * (1.0 - ph) * 0.4;
  float a = (borde * 0.9 + lleno + scan + pulso) * (0.55 + 0.45 * uHot) * uShow * step(h, 1.02);
  gl_FragColor = vec4(mix(uAc, uHi, borde * 0.5 + pulso), a);
}`;

const COLUMNA_VS = /* glsl */ `
varying vec2 vUv; varying float vF;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vF = abs(dot(normalize(normalMatrix * vec3(normal.x, 0.0, normal.z)), normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;

const COLUMNA_FS = /* glsl */ `
uniform vec3 uAc, uHi;
uniform float uTime, uHot, uShow;
varying vec2 vUv; varying float vF;
void main() {
  float sube = pow(1.0 - vUv.y, 1.6);
  float bandas = 0.75 + 0.25 * sin(vUv.y * 40.0 - uTime * 4.0);
  float bordes = pow(1.0 - vF, 2.0);
  gl_FragColor = vec4(mix(uAc, uHi, bordes), sube * bandas * (0.1 + bordes * 0.35) * (0.6 + 0.6 * uHot) * uShow);
}`;

const AGENTES_VS = /* glsl */ `
attribute vec3 aCol;
attribute float aModo;
attribute float aSeed;
uniform float uTime, uScale, uHot, uShow;
varying vec3 vCol; varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float late = aModo > 0.5 && aModo < 1.5 ? 0.6 + 0.4 * sin(uTime * 4.0 + aSeed * 20.0) : 1.0;
  float parpadeo = aModo > 1.5 && aModo < 2.5 ? step(0.0, sin(uTime * 3.2 + aSeed * 9.0)) * 0.7 + 0.3 : 1.0;
  float reposo = aModo > 2.5 ? 0.62 : 1.0;
  vCol = aCol;
  vA = late * parpadeo * reposo * uShow;
  gl_PointSize = min((8.0 + uHot * 3.0) * (aModo > 0.5 && aModo < 1.5 ? late : 1.0) * uScale * (7.0 / -mv.z), 20.0 * uScale);
  gl_Position = projectionMatrix * mv;
}`;

const AGENTES_FS = /* glsl */ `
varying vec3 vCol; varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float c = smoothstep(0.45, 0.2, d) + pow(1.0 - d, 2.4) * 0.6;
  gl_FragColor = vec4(mix(vCol, vec3(1.0), smoothstep(0.3, 0.0, d) * 0.5), c * vA);
}`;

const FARO_VS = /* glsl */ `
uniform float uScale, uHot, uTime, uShow;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vA = (0.7 + 0.3 * sin(uTime * 2.2)) * uShow;
  gl_PointSize = min((30.0 + uHot * 10.0) * uScale * (7.0 / -mv.z), 60.0 * uScale);
  gl_Position = projectionMatrix * mv;
}`;

const FARO_FS = /* glsl */ `
uniform vec3 uAc, uHi;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float c = exp(-d * d * 18.0) * 1.2 + exp(-d * d * 3.5) * 0.3;
  gl_FragColor = vec4(mix(uAc, uHi, exp(-d * d * 10.0)), c * vA);
}`;

// ───────── Utilidades ─────────
const lin = (hex: string, out = new THREE.Vector3()) => {
  const c = new THREE.Color(hex); // pasa de sRGB al espacio lineal de trabajo
  return out.set(c.r, c.g, c.b);
};

/** Línea cerrada (anillo) con coordenada aU 0-1 a lo largo. */
function geoAnillo(r: number, seg = 220): THREE.BufferGeometry {
  const pos = new Float32Array((seg + 1) * 3);
  const u = new Float32Array(seg + 1);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    pos.set([Math.cos(a) * r, 0, Math.sin(a) * r], i * 3);
    u[i] = i / seg;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aU', new THREE.BufferAttribute(u, 1));
  return g;
}

/** Contorno hexagonal en el plano XZ. */
function geoHex(r: number): THREE.BufferGeometry {
  const pts: number[] = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    pts.push(Math.cos(a) * r, 0, Math.sin(a) * r);
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}

const MODO: Record<Tono, number> = { ok: 1, warn: 2, bad: 2, idle: 3, hi: 0 };

interface OficinaObj {
  id: string;
  grupo: THREE.Group;
  arco: THREE.Line;
  haz: THREE.Points;
  pos: THREE.Vector3;
  u: { uHot: { value: number }; uShow: { value: number }; uFlow: { value: number } };
  agentes: THREE.BufferGeometry;
  actividad: number;
  geos: THREE.BufferGeometry[];
  mats: THREE.Material[];
}

export function BusinessCore({ theme, activo, oficinas, seleccion, onSeleccion, entrada, centro = { x: 0.385, y: 0.5 }, onFrame, onFps }: BusinessCoreProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [gen, setGen] = useState(0);
  const props = useRef({ theme, activo, oficinas, seleccion, onSeleccion, entrada, centro, onFrame, onFps });
  props.current = { theme, activo, oficinas, seleccion, onSeleccion, entrada, centro, onFrame, onFps };
  const api = useRef<{ resume: () => void; theme: (t: AtlasTheme) => void; oficinas: (o: OficinaEscena[]) => void; entrada: () => void; seleccion: (id: string | null) => void; resize: () => void } | null>(null);

  useEffect(() => {
    if (activo) api.current?.resume();
  }, [activo]);
  useEffect(() => api.current?.theme(theme), [theme]);
  useEffect(() => api.current?.oficinas(oficinas), [oficinas]);
  useEffect(() => api.current?.seleccion(seleccion), [seleccion]);
  const lastEntrada = useRef(entrada);
  useEffect(() => {
    if (entrada !== lastEntrada.current) {
      lastEntrada.current = entrada;
      api.current?.entrada();
    }
  }, [entrada]);
  useEffect(() => api.current?.resize(), [centro.x, centro.y]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      setFailed(true);
      return;
    }
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block';
    host.appendChild(renderer.domElement);
    let raf = 0;
    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onRestored = () => setGen((g) => g + 1);
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const scene = new THREE.Scene();
    const bg = new THREE.Color();
    scene.background = bg;
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
    camera.position.copy(CAM_BASE);

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.62, 0.5, 0.16);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    // Uniformes compartidos (el tema los cambia sin tocar geometría).
    const U = {
      uTime: { value: 0 },
      uAssemble: { value: calm ? 1 : 0 },
      uScale: { value: 1 },
      uDim: { value: 1 },
      uBeat: { value: 0 },
      uFloor: { value: SUELO },
      uMirror: { value: 0 },
      uAc: { value: new THREE.Vector3() },
      uHi: { value: new THREE.Vector3() },
      uOk: { value: new THREE.Vector3() },
      uWaves: { value: [new THREE.Vector4(0, 1, 0, -99), new THREE.Vector4(0, 1, 0, -99), new THREE.Vector4(0, 1, 0, -99)] },
    };
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const sm = (vs: string, fs: string, extra: Record<string, { value: unknown }> = {}) => {
      const m = new THREE.ShaderMaterial({ uniforms: { ...U, ...extra }, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
      mats.push(m);
      return m;
    };
    const keep = <G extends THREE.BufferGeometry>(g: G) => (geos.push(g), g);

    // ── Esfera ──
    const nucleo = new THREE.Group();
    scene.add(nucleo);
    const pos = esferaFibonacci(N_NODOS, R);
    const seeds = new Float32Array(N_NODOS);
    for (let i = 0; i < N_NODOS; i++) {
      const s = Math.sin(i * 12.9898 + 1.7) * 43758.5453;
      seeds[i] = s - Math.floor(s);
    }
    const nodosGeo = keep(new THREE.BufferGeometry());
    nodosGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    nodosGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    const lineasGeo = keep(new THREE.BufferGeometry());
    lineasGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    lineasGeo.setIndex(new THREE.BufferAttribute(aristasVecinas(pos, 3), 1));
    nucleo.add(new THREE.LineSegments(lineasGeo, sm(LINEAS_VS, LINEAS_FS)));
    nucleo.add(new THREE.Points(nodosGeo, sm(NODOS_VS, NODOS_FS)));
    // Reflejo: los mismos nodos, reflejados bajo el suelo y apagándose con la distancia.
    const reflejo = new THREE.Points(nodosGeo, sm(NODOS_VS, NODOS_FS, { uMirror: { value: 1 } }));
    nucleo.add(reflejo);
    // Malla interior que gira al revés.
    const icos = new THREE.LineSegments(keep(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(R * 0.6, 1))), sm(LINEAS_VS, ICOS_FS));
    scene.add(icos);
    // Núcleo de energía (siempre de cara a la cámara).
    const energia = new THREE.Mesh(keep(new THREE.PlaneGeometry(2.3, 2.3)), sm(ENERGIA_VS, ENERGIA_FS));
    scene.add(energia);
    // Anillos orbitales con una cabeza de luz que los recorre.
    const anillos = [
      { r: 1.62, rot: [1.33, 0, 0.16], op: 0.3, dash: 0, vel: 0.05 },
      { r: 1.95, rot: [1.18, 0, -0.32], op: 0.22, dash: 90, vel: -0.035 },
      { r: 2.45, rot: [1.46, 0, 0.42], op: 0.1, dash: 0, vel: 0.02 },
      { r: 1.44, rot: [1.5, 0, 0.05], op: 0.2, dash: 180, vel: 0.03 },
      { r: 1.5, rot: [0.35, 0, 1.15], op: 0.12, dash: 0, vel: -0.06 },
      { r: 2.2, rot: [1.26, 0, 0.12], op: 0.14, dash: 28, vel: -0.025 },
    ].map((a) => {
      const l = new THREE.Line(keep(geoAnillo(a.r)), sm(ANILLO_VS, ANILLO_FS, { uOp: { value: a.op }, uDash: { value: a.dash }, uVel: { value: a.vel } }));
      l.rotation.set(a.rot[0]!, a.rot[1]!, a.rot[2]!);
      scene.add(l);
      return l;
    });
    // Polvo.
    const rnd = (() => {
      let s = 7;
      return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    })();
    const polvoPos = new Float32Array(N_POLVO * 3);
    const polvoSeed = new Float32Array(N_POLVO);
    for (let i = 0; i < N_POLVO; i++) {
      const r = 1.7 + Math.pow(rnd(), 0.7) * 4.6;
      const th = rnd() * Math.PI * 2;
      const y = (rnd() * 2 - 1) * 0.75;
      const k = Math.sqrt(1 - y * y);
      polvoPos.set([Math.cos(th) * k * r, y * r * 0.7, Math.sin(th) * k * r], i * 3);
      polvoSeed[i] = rnd();
    }
    const polvoGeo = keep(new THREE.BufferGeometry());
    polvoGeo.setAttribute('position', new THREE.BufferAttribute(polvoPos, 3));
    polvoGeo.setAttribute('aSeed', new THREE.BufferAttribute(polvoSeed, 1));
    const polvo = new THREE.Points(polvoGeo, sm(POLVO_VS, POLVO_FS));
    scene.add(polvo);
    // Suelo de rejilla.
    const suelo = new THREE.Mesh(keep(new THREE.PlaneGeometry(40, 40)), sm(SUELO_VS, SUELO_FS));
    suelo.rotation.x = -Math.PI / 2;
    suelo.position.y = SUELO;
    scene.add(suelo);

    // ── Oficinas ──
    const tonos: Record<Tono, THREE.Vector3> = { ok: new THREE.Vector3(), warn: new THREE.Vector3(), bad: new THREE.Vector3(), idle: new THREE.Vector3(), hi: new THREE.Vector3() };
    let ofis: OficinaObj[] = [];
    let claveOfis = '';
    const quitarOficinas = () => {
      for (const o of ofis) {
        scene.remove(o.grupo, o.arco, o.haz);
        o.geos.forEach((g) => g.dispose());
        o.mats.forEach((m) => m.dispose());
      }
      ofis = [];
    };
    const pintarAgentes = (o: OficinaObj, lista: OficinaEscena['agentes']) => {
      const col = o.agentes.getAttribute('aCol') as THREE.BufferAttribute;
      const modo = o.agentes.getAttribute('aModo') as THREE.BufferAttribute;
      lista.forEach((a, i) => {
        const t = tonoEstado(a.estado);
        const v = tonos[t];
        col.setXYZ(i, v.x, v.y, v.z);
        modo.setX(i, MODO[t]);
      });
      col.needsUpdate = true;
      modo.needsUpdate = true;
      o.actividad = actividadOficina(lista.map((a) => a.estado));
    };
    const construirOficinas = (lista: OficinaEscena[]) => {
      const clave = lista.map((o) => `${o.id}:${o.agentes.length}`).join('|');
      if (clave === claveOfis) {
        lista.forEach((l) => {
          const o = ofis.find((x) => x.id === l.id);
          if (o) pintarAgentes(o, l.agentes);
        });
        return;
      }
      claveOfis = clave;
      quitarOficinas();
      const sitios = posicionesOficinas(lista.length);
      lista.forEach((of, idx) => {
        const p = sitios[idx]!;
        const og: THREE.BufferGeometry[] = [];
        const om: THREE.Material[] = [];
        const u = { uHot: { value: 0 }, uShow: { value: 0 }, uFlow: { value: Math.random() } };
        const m = (vs: string, fs: string, extra: Record<string, { value: unknown }> = {}) => {
          const mm = new THREE.ShaderMaterial({ uniforms: { ...U, ...u, ...extra }, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
          om.push(mm);
          return mm;
        };
        const g = <G extends THREE.BufferGeometry>(x: G) => (og.push(x), x);
        const grupo = new THREE.Group();
        grupo.position.set(...p);
        grupo.rotation.x = 0.62; // la plataforma se inclina hacia la cámara
        // Plataforma: hexágono relleno, dos contornos y columna de luz.
        const plat = new THREE.Mesh(g(new THREE.CircleGeometry(0.4, 6).rotateX(-Math.PI / 2)), m(HEX_VS, HEX_FS));
        grupo.add(plat);
        const contorno = (r: number, op: number) => {
          const mat = new THREE.LineBasicMaterial({ transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
          om.push(mat);
          const l = new THREE.Line(g(geoHex(r)), mat);
          l.userData.tono = 'hi';
          return l;
        };
        const hexExt = contorno(0.47, 0.55);
        hexExt.position.y = -0.02;
        const hexInt = contorno(0.25, 0.4);
        hexInt.position.y = 0.01;
        grupo.add(hexExt, hexInt);
        // Anillos que giran (discontinuos), a dos alturas.
        const giros: THREE.Line[] = [];
        for (const [r, y, dash, op] of [
          [0.56, 0.05, 36, 0.32],
          [0.64, 0.12, 64, 0.2],
        ] as const) {
          const l = new THREE.Line(g(geoAnillo(r, 160)), m(ANILLO_VS, ANILLO_FS, { uOp: { value: op }, uDash: { value: dash }, uVel: { value: 0.12 }, uDim: { value: 1 } }));
          l.position.y = y;
          grupo.add(l);
          giros.push(l);
        }
        grupo.userData.giros = giros;
        const col = new THREE.Mesh(g(new THREE.CylinderGeometry(0.33, 0.12, 0.85, 36, 1, true).translate(0, 0.42, 0)), m(COLUMNA_VS, COLUMNA_FS));
        grupo.add(col);
        // Faro en el centro.
        const faro = new THREE.Points(g(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0.08, 0], 3))), m(FARO_VS, FARO_FS));
        grupo.add(faro);
        // Agentes: un punto por agente real alrededor del hexágono interior.
        const n = Math.max(1, of.agentes.length);
        const ap = new Float32Array(of.agentes.length * 3);
        const ac = new Float32Array(of.agentes.length * 3);
        const am = new Float32Array(of.agentes.length);
        const as = new Float32Array(of.agentes.length);
        for (let i = 0; i < of.agentes.length; i++) {
          const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
          ap.set([Math.cos(a) * 0.34, 0.04, Math.sin(a) * 0.34], i * 3);
          as[i] = i / n;
        }
        const agentes = g(new THREE.BufferGeometry());
        agentes.setAttribute('position', new THREE.BufferAttribute(ap, 3));
        agentes.setAttribute('aCol', new THREE.BufferAttribute(ac, 3));
        agentes.setAttribute('aModo', new THREE.BufferAttribute(am, 1));
        agentes.setAttribute('aSeed', new THREE.BufferAttribute(as, 1));
        grupo.add(new THREE.Points(agentes, m(AGENTES_VS, AGENTES_FS)));
        scene.add(grupo);

        // Arco y haz de partículas (ida: tareas; vuelta: informes).
        const { a, c, b } = arcoOficina([p[0], p[1] - 0.02, p[2]] as Vec3, R);
        const curva = new THREE.QuadraticBezierCurve3(new THREE.Vector3(...a), new THREE.Vector3(...c), new THREE.Vector3(...b));
        const pts = curva.getPoints(64);
        const arcoGeo = g(new THREE.BufferGeometry().setFromPoints(pts));
        arcoGeo.setAttribute('aU', new THREE.BufferAttribute(Float32Array.from(pts.map((_, i) => i / 64)), 1));
        const arco = new THREE.Line(arcoGeo, m(ARCO_VS, ARCO_FS));
        scene.add(arco);
        const hazGeo = g(new THREE.BufferGeometry());
        const u0 = new Float32Array(PARTICULAS);
        const dir = new Float32Array(PARTICULAS);
        const sd = new Float32Array(PARTICULAS);
        for (let i = 0; i < PARTICULAS; i++) {
          u0[i] = i / PARTICULAS + Math.random() * 0.03;
          dir[i] = i % 3 === 2 ? -1 : 1;
          sd[i] = Math.random();
        }
        hazGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTICULAS * 3), 3));
        hazGeo.setAttribute('aU0', new THREE.BufferAttribute(u0, 1));
        hazGeo.setAttribute('aDir', new THREE.BufferAttribute(dir, 1));
        hazGeo.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
        const haz = new THREE.Points(hazGeo, m(HAZ_VS, HAZ_FS, { uA: { value: curva.v0 }, uC: { value: curva.v1 }, uB: { value: curva.v2 } }));
        haz.frustumCulled = false;
        scene.add(haz);

        const obj: OficinaObj = { id: of.id, grupo, arco, haz, pos: new THREE.Vector3(...p), u, agentes, actividad: 0, geos: og, mats: om };
        pintarAgentes(obj, of.agentes);
        ofis.push(obj);
      });
      pintarContornos();
    };
    const pintarContornos = () => {
      for (const o of ofis)
        o.grupo.traverse((x) => {
          if (x instanceof THREE.Line && x.material instanceof THREE.LineBasicMaterial) x.material.color.setRGB(U.uHi.value.x, U.uHi.value.y, U.uHi.value.z);
        });
    };

    const aplicarTema = (t: AtlasTheme) => {
      const p = THEMES[t];
      lin(p.ac, U.uAc.value);
      lin(p.hi, U.uHi.value);
      lin(p.ok, U.uOk.value);
      lin(p.ok, tonos.ok);
      lin(p.warn, tonos.warn);
      lin(p.bad, tonos.bad);
      lin(p.hi, tonos.hi);
      tonos.idle.copy(U.uHi.value).multiplyScalar(0.35);
      bg.set(p.bg);
      pintarContornos();
      // Los agentes guardan el color en un atributo: se vuelven a pintar.
      const lista = props.current.oficinas;
      ofis.forEach((o) => {
        const l = lista.find((x) => x.id === o.id);
        if (l) pintarAgentes(o, l.agentes);
      });
    };
    aplicarTema(props.current.theme);
    construirOficinas(props.current.oficinas);

    // ── Tamaño y encuadre (la esfera va donde diga `centro`, no en el centro de la pantalla) ──
    let W = 1;
    let H = 1;
    const resize = () => {
      W = Math.max(1, host.clientWidth);
      H = Math.max(1, host.clientHeight);
      renderer.setPixelRatio(dpr);
      renderer.setSize(W, H, false);
      composer.setPixelRatio(dpr);
      composer.setSize(W, H);
      camera.aspect = W / H;
      const c = props.current.centro;
      camera.setViewOffset(W, H, W / 2 - c.x * W, H / 2 - c.y * H, W, H);
      camera.updateProjectionMatrix();
      U.uScale.value = (H * dpr) / 1080;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    // ── Ondas ──
    let ondaIdx = 0;
    const lanzarOnda = (dir?: THREE.Vector3) => {
      const d = dir ? dir.clone().normalize() : new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
      // Las ondas van en coordenadas de la esfera, que gira: se pasa la dirección al espacio local.
      d.applyQuaternion(nucleo.quaternion.clone().invert());
      U.uWaves.value[ondaIdx % 3]!.set(d.x, d.y, d.z, U.uTime.value);
      ondaIdx++;
    };

    // ── Cámara ──
    const cam = { pos: CAM_BASE.clone(), mira: MIRA_BASE.clone(), tPos: CAM_BASE.clone(), tMira: MIRA_BASE.clone() };
    let sel: string | null = props.current.seleccion;
    const objetivo = () => {
      const o = sel ? ofis.find((x) => x.id === sel) : undefined;
      if (o) {
        cam.tMira.copy(o.pos).multiplyScalar(0.96).add(new THREE.Vector3(0, -0.08, 0));
        const lado = new THREE.Vector3(o.pos.x * 0.45, 0.7, 1).normalize();
        cam.tPos.copy(cam.tMira).addScaledVector(lado, 3.9);
      } else {
        cam.tMira.copy(MIRA_BASE);
        cam.tPos.copy(CAM_BASE);
      }
    };

    // ── Ratón: paralaje, cursor y pulsación ──
    const raton = { x: 0, y: 0, sx: 0, sy: 0 };
    let proy: Proyeccion = { nucleo: { x: 0, y: 0, r: 0 }, oficinas: new Map() };
    const tmp = new THREE.Vector3();
    const enPantalla = (p: THREE.Vector3) => {
      tmp.copy(p).project(camera);
      return { x: ((tmp.x + 1) / 2) * W, y: ((1 - tmp.y) / 2) * H };
    };
    const radioPantalla = (p: THREE.Vector3, r: number) => {
      const a = enPantalla(p);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(r).add(p);
      const b = enPantalla(right);
      return Math.hypot(b.x - a.x, b.y - a.y);
    };
    const queHay = (cx: number, cy: number): string | 'nucleo' | null => {
      const r = host.getBoundingClientRect();
      const x = cx - r.left;
      const y = cy - r.top;
      for (const [id, o] of proy.oficinas) if (Math.hypot(x - o.x, y - o.y) < o.r) return id;
      if (Math.hypot(x - proy.nucleo.x, y - proy.nucleo.y) < proy.nucleo.r) return 'nucleo';
      return null;
    };
    const onMove = (e: PointerEvent) => {
      raton.x = (e.clientX / window.innerWidth) * 2 - 1;
      raton.y = (e.clientY / window.innerHeight) * 2 - 1;
      const h = queHay(e.clientX, e.clientY);
      renderer.domElement.style.cursor = h && !(h === 'nucleo' && !sel) ? 'pointer' : '';
    };
    const onClick = (e: MouseEvent) => {
      const h = queHay(e.clientX, e.clientY);
      if (h === 'nucleo') props.current.onSeleccion(null);
      else if (h) props.current.onSeleccion(h === sel ? null : h);
    };
    window.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('click', onClick);

    // ── Bucle ──
    let last = performance.now();
    let t = 0;
    let ensamblaDesde = calm ? -99 : 0;
    let siguienteOnda = 1.6;
    let frames = 0;
    let fpsAt = last;
    let lentos = 0;
    let calidad = 2; // 2 = bloom y dpr completo; 1 = dpr 1; 0 = sin bloom
    const frame = (now: number) => {
      if (!props.current.activo) {
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      U.uTime.value = t;
      const vel = calm ? 0.3 : 1;
      if (!calm) U.uAssemble.value = Math.min(1, Math.max(0, (t - ensamblaDesde) / 2.1));
      const montado = U.uAssemble.value;

      nucleo.rotation.y += dt * 0.07 * vel;
      nucleo.rotation.x = Math.sin(t * 0.13) * 0.07;
      icos.rotation.y -= dt * 0.11 * vel;
      icos.rotation.z += dt * 0.045 * vel;
      anillos.forEach((a, i) => (a.rotation.y += dt * (i === 1 ? -0.03 : 0.022) * vel));
      polvo.rotation.y += dt * 0.012 * vel;
      energia.quaternion.copy(camera.quaternion);
      U.uBeat.value *= Math.pow(0.04, dt);

      if (!calm && t > siguienteOnda) {
        lanzarOnda();
        siguienteOnda = t + 2.6 + Math.random() * 2.4;
      }

      // Oficinas: aparecen al final del ensamblaje; la elegida se enciende y el resto se atenúa.
      const muestra = Math.min(1, Math.max(0, (montado - 0.62) / 0.38));
      for (const o of ofis) {
        const hot = sel === o.id ? 1 : 0;
        o.u.uHot.value += (hot - o.u.uHot.value) * Math.min(1, dt * 4);
        const show = muestra * (sel && sel !== o.id ? 0.35 : 1);
        o.u.uShow.value += (show - o.u.uShow.value) * Math.min(1, dt * 5);
        o.u.uFlow.value += dt * (0.08 + 0.42 * o.actividad) * (1 + o.u.uHot.value * 0.8) * vel;
        const giros = o.grupo.userData.giros as THREE.Line[];
        giros[0]!.rotation.y += dt * 0.5 * vel;
        giros[1]!.rotation.y -= dt * 0.32 * vel;
        o.grupo.scale.setScalar(0.92 + 0.08 * muestra + o.u.uHot.value * 0.06);
      }
      const dim = sel ? 0.5 : 1;
      U.uDim.value += (dim - U.uDim.value) * Math.min(1, dt * 3);

      // Cámara amortiguada + paralaje leve con el ratón.
      raton.sx += (raton.x - raton.sx) * Math.min(1, dt * 2.5);
      raton.sy += (raton.y - raton.sy) * Math.min(1, dt * 2.5);
      objetivo();
      const k = calm ? Math.min(1, dt * 6) : 1 - Math.exp(-dt * 2.6);
      cam.pos.lerp(cam.tPos, k);
      cam.mira.lerp(cam.tMira, k);
      const par = sel ? 0.08 : 0.28;
      camera.position.set(cam.pos.x + raton.sx * par, cam.pos.y - raton.sy * par * 0.6, cam.pos.z);
      camera.lookAt(cam.mira);

      composer.render(dt);

      // Proyecciones para las etiquetas HTML.
      const c0 = enPantalla(new THREE.Vector3());
      proy.nucleo.x = c0.x;
      proy.nucleo.y = c0.y;
      proy.nucleo.r = radioPantalla(new THREE.Vector3(), R * 1.02);
      for (const o of ofis) {
        const s = enPantalla(o.pos);
        const prev = proy.oficinas.get(o.id);
        const r = radioPantalla(o.pos, 0.55);
        if (prev) {
          prev.x = s.x;
          prev.y = s.y;
          prev.r = r;
        } else proy.oficinas.set(o.id, { x: s.x, y: s.y, r });
      }
      for (const id of proy.oficinas.keys()) if (!ofis.some((o) => o.id === id)) proy.oficinas.delete(id);
      props.current.onFrame?.(proy);

      // fps y calidad adaptable.
      frames++;
      if (now - fpsAt >= 1000) {
        const fps = Math.round((frames * 1000) / (now - fpsAt));
        props.current.onFps?.(fps);
        frames = 0;
        fpsAt = now;
        lentos = fps < 50 && t > 3 ? lentos + 1 : 0;
        if (lentos >= 3 && calidad > 0) {
          calidad--;
          lentos = 0;
          if (calidad === 1) dpr = 1;
          if (calidad === 0) bloom.enabled = false;
          resize();
        }
      }
    };

    api.current = {
      resume: () => {
        if (raf) return;
        last = performance.now();
        raf = requestAnimationFrame(frame);
      },
      theme: (th) => {
        aplicarTema(th);
        U.uBeat.value = 1;
        lanzarOnda(new THREE.Vector3(0, 1, 0));
      },
      oficinas: (o) => construirOficinas(o),
      entrada: () => {
        if (calm) return;
        ensamblaDesde = t;
        U.uAssemble.value = 0;
      },
      seleccion: (id) => {
        if (id === sel) return;
        sel = id;
        const o = id ? ofis.find((x) => x.id === id) : undefined;
        lanzarOnda(o ? o.pos : new THREE.Vector3(0, 0, 1));
        U.uBeat.value = 0.8;
      },
      resize,
    };
    // Compila los shaders ya (aunque businessOS no esté a la vista): así la primera entrada no da tirones.
    void renderer.compileAsync(scene, camera).catch(() => {});
    if (props.current.activo) raf = requestAnimationFrame(frame);

    return () => {
      api.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('click', onClick);
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      quitarOficinas();
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      bloom.dispose();
      composer.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
      renderer.domElement.remove();
      proy = { nucleo: { x: 0, y: 0, r: 0 }, oficinas: new Map() };
    };
  }, [gen]);

  return (
    <div ref={hostRef} className="bos-canvas">
      {failed && <p className="bos-fail">No se pudo iniciar el núcleo 3D (WebGL no disponible).</p>}
    </div>
  );
}
