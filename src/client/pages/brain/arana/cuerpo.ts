// Aspecto de la araña «Depredadora»: placas de metal, juntas encendidas, ocho ojos, rastro de seda, hilo de luz hacia
// el destino y arcos hacia las notas que enlaza la que está leyendo. El movimiento lo decide marcha.ts.

import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, DoubleSide, DynamicDrawUsage, EdgesGeometry, Group, IcosahedronGeometry, InstancedMesh,
  LatheGeometry, Line, LineBasicMaterial, LineSegments, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshMatcapMaterial, PlaneGeometry, Quaternion, RingGeometry, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector2, Vector3,
  type Material, type Object3D,
} from 'three';
import { K, type Marcha } from './marcha';
import type { Terreno } from './terreno';

const AGUA = new Color('#8cf0e6');
const ROSA = new Color('#ff5a7e');
const HIELO = new Color('#dffcff');
export type Tono = 'read' | 'write' | 'search';
const TONOS: Record<Tono, Color> = { read: AGUA, write: ROSA, search: new Color('#f5b942') };
/** Se dibuja después de todas las nebulosas. */
const ORDEN = 1000;
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const N_HILO = 48;
const N_RASTRO = 150;
const N_ENLACES = 12;
const TRAMOS = 24;

const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const q1 = new Quaternion();
const m1 = new Matrix4();

const luz = (c: Color, k = 1) => new MeshBasicMaterial({ color: c.clone().multiplyScalar(k) });
const trazo = (c: Color, k: number, opacity: number) => new LineBasicMaterial({ color: c.clone().multiplyScalar(k), transparent: true, opacity, depthWrite: false });
/** Pieza de pata torneada: más ancha hacia el centro, como una pata real. */
const torneada = (radios: number[]) => new LatheGeometry(radios.map((r, i) => new Vector2(r, i / (radios.length - 1) - 0.5)), 8);

class Tubos {
  readonly malla: InstancedMesh;
  constructor(n: number, mat: Material, g: BufferGeometry = new CylinderGeometry(1, 1, 1, 6, 1), orden = 8) {
    this.malla = new InstancedMesh(g, mat, n);
    this.malla.instanceMatrix.setUsage(DynamicDrawUsage);
    this.malla.frustumCulled = false;
    this.malla.renderOrder = ORDEN + orden;
  }
  pon(i: number, a: Vector3, b: Vector3, r: number): void {
    v1.subVectors(b, a);
    const l = v1.length() || 1e-4;
    q1.setFromUnitVectors(Y, v1.divideScalar(l));
    m1.compose(v2.addVectors(a, b).multiplyScalar(0.5), q1, v3.set(r, l, r));
    this.malla.setMatrixAt(i, m1);
    this.malla.instanceMatrix.needsUpdate = true;
  }
}
class Bolas extends Tubos {
  constructor(n: number, mat: Material) {
    super(n, mat, new IcosahedronGeometry(1, 1), 9);
  }
  bola(i: number, p: Vector3, r: number): void {
    this.malla.setMatrixAt(i, m1.makeScale(r, r, r).setPosition(p));
    this.malla.instanceMatrix.needsUpdate = true;
  }
}

/** Acero pulido con los reflejos dibujados en una textura: se ve igual sin luces y cuesta poco. */
function acero(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!;
  const radial = (cx: number, cy: number, r0: number, r1: number, paradas: [number, string][]) => {
    const g = x.createRadialGradient(cx, cy, r0, cx, cy, r1);
    for (const [k, color] of paradas) g.addColorStop(k, color);
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 256);
  };
  x.fillStyle = '#15222d';
  x.fillRect(0, 0, 256, 256);
  radial(105, 85, 0, 150, [[0, '#86aabb'], [0.35, '#3d5563'], [1, 'rgba(16,27,36,0)']]);
  radial(88, 60, 0, 40, [[0, '#ffffff'], [0.5, 'rgba(210,240,250,.55)'], [1, 'rgba(210,240,250,0)']]);
  radial(205, 200, 0, 90, [[0, 'rgba(255,90,126,.75)'], [1, 'rgba(255,90,126,0)']]);
  radial(128, 128, 90, 128, [[0, 'rgba(140,240,230,0)'], [0.7, 'rgba(140,240,230,.4)'], [1, 'rgba(170,255,246,1)']]);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Punto de un arco que sale de `a`, sube y cae en `b`. */
function arco(a: Vector3, b: Vector3, sube: number, k: number, out: Vector3): Vector3 {
  const r = 1 - k;
  const cy = (a.y + b.y) / 2 + sube;
  return out.set(r * r * a.x + r * k * (a.x + b.x) + k * k * b.x, r * r * a.y + 2 * r * k * cy + k * k * b.y, r * r * a.z + r * k * (a.z + b.z) + k * k * b.z);
}
const dinamico = (n: number) => new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);

export class Cuerpo {
  readonly grupo = new Group();
  tono: Tono = 'read';
  private readonly tronco = new Group();
  private readonly abdomen = new Group();
  private readonly colmillos: Mesh[];
  private readonly matNucleo = luz(ROSA);
  private readonly matOjos = luz(ROSA);
  private readonly femur: Tubos;
  private readonly rotula: Tubos;
  private readonly tibia: Tubos;
  private readonly tarso: Tubos;
  private readonly palpos: Tubos;
  private readonly nervios: Tubos;
  private readonly puas: Tubos;
  private readonly juntas = new Bolas(24, luz(AGUA, 1.05));
  private readonly pies = new Bolas(8, luz(HIELO));
  private readonly sombra: Mesh;
  private readonly ondas: { malla: Mesh<RingGeometry, MeshBasicMaterial>; t: number; fuerza: number }[];
  private onda = 0;
  private readonly hilo: Line<BufferGeometry, LineBasicMaterial>;
  private readonly rastro: Line<BufferGeometry, LineBasicMaterial>;
  private huellas: Vector3[] = [];
  private readonly enlaces: LineSegments<BufferGeometry, LineBasicMaterial>;
  private tendido = 0;
  private notaTendida = '';

  constructor() {
    const metal = new MeshMatcapMaterial({ matcap: acero(), flatShading: true });
    const pieza = (g: BufferGeometry, p: [number, number, number], s: [number, number, number], brillo = 0.6, umbral = 14): Mesh => {
      const o = new Mesh(g, metal);
      o.position.set(...p).multiplyScalar(K);
      o.scale.set(...s).multiplyScalar(K);
      o.renderOrder = ORDEN + 9;
      const aristas = new LineSegments(new EdgesGeometry(g, umbral), trazo(AGUA, brillo, 0.42));
      aristas.renderOrder = ORDEN + 10;
      o.add(aristas);
      return o;
    };

    // cabeza y tórax
    const torso = new SphereGeometry(1, 14, 9);
    const tp = torso.getAttribute('position');
    for (let i = 0; i < tp.count; i++) {
      const z = tp.getZ(i);
      const cresta = tp.getY(i) > 0 ? 1 + 0.25 * Math.max(0, z) - 0.18 * Math.exp(-(z * z) * 12) : 1;
      tp.setXY(i, tp.getX(i) * (z > 0 ? 1 - 0.34 * z * z : 1), tp.getY(i) * cresta);
    }
    torso.computeVertexNormals();
    this.tronco.add(pieza(torso, [0, 0.02, 0.26], [0.47, 0.29, 0.62]), pieza(new CylinderGeometry(0.5, 1, 1, 8), [0, 0.05, -0.34], [0.12, 0.2, 0.12]));

    // abdomen con galones encendidos
    this.abdomen.position.set(0, 0.06 * K, -0.38 * K);
    const forma = (z: number) => (z < 0 ? 1 - 0.42 * z * z : 1 - 0.1 * z);
    const ab = new SphereGeometry(1, 16, 14);
    const ap = ab.getAttribute('position');
    for (let i = 0; i < ap.count; i++) ap.setXY(i, ap.getX(i) * forma(ap.getZ(i)), ap.getY(i) * forma(ap.getZ(i)));
    ab.computeVertexNormals();
    this.abdomen.add(pieza(ab, [0, 0.16, -0.78], [0.6, 0.5, 0.84], 0.4, 10));
    for (let i = 0; i < 5; i++)
      for (const s of [-1, 1]) {
        const z = -0.36 - i * 0.2;
        const f = (z + 0.78) / 0.84;
        const x = 0.085;
        const y = 0.172 + 0.5 * forma(f) * Math.sqrt(Math.max(0, 1 - f * f - (x / 0.6) ** 2));
        const o = new Mesh(new BoxGeometry(0.2 - i * 0.022, 0.03, 0.055), this.matNucleo);
        o.position.set(x * s, y, z - 0.02).multiplyScalar(K);
        o.scale.setScalar(K);
        o.rotation.set(Math.asin(MathUtils.clamp(f, -0.8, 0.8)) * 0.6, s * 0.6, -s * 0.14);
        o.renderOrder = ORDEN + 11;
        this.abdomen.add(o);
      }
    for (const s of [-1, 1]) {
      const hilera = pieza(new ConeGeometry(1, 1, 6), [0.09 * s, 0.05, -1.62], [0.06, 0.24, 0.06]);
      hilera.rotation.x = -Math.PI * 0.42;
      this.abdomen.add(hilera);
    }
    this.tronco.add(this.abdomen);

    for (const [x, y, z, r] of [[0.085, 0.15, 0.845, 0.07], [0.2, 0.16, 0.76, 0.048], [0.12, 0.26, 0.69, 0.036], [0.26, 0.21, 0.6, 0.032]] as const)
      for (const s of [-1, 1]) {
        const o = new Mesh(new SphereGeometry(r * K, 12, 8), this.matOjos);
        o.position.set(x * s, y, z).multiplyScalar(K);
        o.renderOrder = ORDEN + 11;
        this.tronco.add(o);
      }
    this.colmillos = [-1, 1].map((s) => {
      const o = pieza(new ConeGeometry(1, 1, 7), [0.12 * s, -0.12, 0.9], [0.095, 0.42, 0.1]);
      o.rotation.x = Math.PI * 0.82;
      this.tronco.add(o);
      return o;
    });

    this.femur = new Tubos(8, metal, torneada([0.55, 0.95, 1, 0.86, 0.62]));
    this.rotula = new Tubos(8, metal, torneada([0.7, 1, 0.8]));
    this.tibia = new Tubos(8, metal, torneada([0.8, 1, 0.8, 0.55]));
    this.tarso = new Tubos(8, metal, torneada([0.9, 0.8, 0.45, 0.12]));
    this.palpos = new Tubos(4, metal, torneada([0.7, 1, 0.6]));
    this.nervios = new Tubos(16, luz(AGUA, 0.95), undefined, 10);
    this.puas = new Tubos(48, luz(AGUA, 0.5), new CylinderGeometry(0.15, 1, 1, 4));

    // sombra de contacto: separa la araña de las estructuras para que siempre se distinga
    this.sombra = this.capa(
      new Mesh(
        new PlaneGeometry(6, 6),
        new ShaderMaterial({
          transparent: true,
          depthWrite: false,
          depthTest: false,
          vertexShader: 'varying vec2 v; void main(){ v=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
          fragmentShader: 'varying vec2 v; void main(){ float d=length(v); gl_FragColor=vec4(0.,.004,.012,.74*pow(max(0.,1.-d),.8)*smoothstep(1.,.6,d)); }',
        }),
      ),
      1,
    );
    this.ondas = Array.from({ length: 14 }, () => {
      const mat = new MeshBasicMaterial({ color: AGUA, transparent: true, opacity: 0, depthWrite: false, depthTest: false, side: DoubleSide, blending: AdditiveBlending });
      const malla = this.capa(new Mesh(new RingGeometry(0.88, 1, 36), mat), 2);
      malla.visible = false;
      return { malla, t: 9, fuerza: 1 };
    });
    this.hilo = this.capa(new Line(new BufferGeometry().setAttribute('position', dinamico(N_HILO)), trazo(AGUA, 1, 0)), 3);
    const rastro = new BufferGeometry().setAttribute('position', dinamico(N_RASTRO)).setAttribute('color', dinamico(N_RASTRO));
    this.rastro = this.capa(new Line(rastro, new LineBasicMaterial({ vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, depthTest: false })), 2);
    this.enlaces = this.capa(new LineSegments(new BufferGeometry().setAttribute('position', dinamico(N_ENLACES * TRAMOS * 2)), trazo(HIELO, 0.9, 0)), 3);
    this.enlaces.material.blending = AdditiveBlending;
    this.grupo.add(this.tronco, ...[this.femur, this.rotula, this.tibia, this.tarso, this.palpos, this.nervios, this.puas, this.juntas, this.pies].map((t) => t.malla));
  }

  private capa<T extends Object3D>(o: T, orden: number): T {
    o.renderOrder = ORDEN + orden;
    o.frustumCulled = false;
    this.grupo.add(o);
    return o;
  }

  pisada(p: Vector3, arriba: Vector3, fuerza: number): void {
    const o = this.ondas[this.onda++ % this.ondas.length]!;
    o.t = 0;
    o.fuerza = fuerza;
    o.malla.material.color.copy(TONOS[this.tono]);
    o.malla.position.copy(p);
    o.malla.quaternion.setFromUnitVectors(Z, arriba);
  }

  /** Sin rastro: al aparecer en otro sitio o rehacer el mundo. */
  borrarRastro(): void {
    this.huellas = [];
    this.notaTendida = '';
  }

  /** Los enlaces de la nota actual han cambiado: se vuelven a tender. */
  refrescarEnlaces(): void {
    this.notaTendida = '';
  }

  actualizar(dt: number, m: Marcha, terreno: Terreno): void {
    this.tronquear(m);
    this.patas(m);
    this.sombra.position.copy(m.pos).addScaledVector(m.arriba, -0.6 * K);
    this.sombra.quaternion.setFromUnitVectors(Z, m.arriba);
    for (const o of this.ondas) {
      o.t += dt;
      const k = o.t / 0.85;
      o.malla.visible = k < 1;
      if (k >= 1) continue;
      o.malla.scale.setScalar((0.06 + k * 0.42) * o.fuerza);
      o.malla.material.opacity = (1 - k) * 0.55;
    }
    this.hilar(dt, m);
    this.dejarRastro(m, terreno);
    this.tender(dt, m);
  }

  private tronquear(m: Marcha): void {
    const t = m.tiempo;
    const anda = Math.min(1, m.vel);
    const lee = m.leyendo && !m.reposar;
    this.tronco.position.copy(m.pos);
    this.tronco.quaternion.copy(m.giro);
    this.tronco.rotateZ(Math.sin(m.s * 2.1) * 0.035 * anda);
    this.tronco.rotateX(lee ? 0.1 + Math.sin(t * 2.3) * 0.02 : -0.02);
    const pulso = lee ? 1.15 + 0.4 * Math.max(0, Math.sin(t * 5)) : 0.95 - m.reposo * 0.35 + 0.1 * Math.sin(t * 1.7);
    this.matNucleo.color.copy(ROSA).multiplyScalar(pulso);
    this.matOjos.color.copy(ROSA).multiplyScalar(pulso * 1.1);
    this.abdomen.rotation.set(Math.sin(t * 1.7) * 0.03 + m.reposo * 0.07, Math.sin(m.s * 2.1) * 0.07 * anda, 0);
    this.colmillos.forEach((c, i) => (c.rotation.z = (i ? 1 : -1) * (0.1 + (lee ? Math.max(0, Math.sin(t * 6 + i)) * 0.16 : 0))));
    [-1, 1].forEach((s, i) => {
      const local = (x: number, y: number, z: number) => new Vector3(x, y, z).multiplyScalar(K).applyQuaternion(m.giro).add(m.pos);
      const codo = local(0.32 * s, 0.14, 1.06);
      this.palpos.pon(i * 2, local(0.22 * s, -0.04, 0.74), codo, 0.06 * K);
      this.palpos.pon(i * 2 + 1, codo, local(0.22 * s, -0.24 + (lee ? Math.sin(t * 7 + i * 2) * 0.09 : 0), 1.32), 0.05 * K);
    });
  }

  private patas(m: Marcha): void {
    m.patas.forEach((p, i) => {
      const o = p.polo.clone().multiplyScalar(0.115 * K);
      this.femur.pon(i, p.cadera, p.rodilla, 0.135 * K);
      this.rotula.pon(i, p.rodilla, p.rotula, 0.12 * K);
      this.tibia.pon(i, p.rotula, p.tobillo, 0.095 * K);
      this.tarso.pon(i, p.tobillo, p.pie, 0.062 * K);
      const enFemur = (k: number) => p.cadera.clone().lerp(p.rodilla, k).add(o);
      this.nervios.pon(i * 2, enFemur(0.18), enFemur(0.9), 0.015);
      this.nervios.pon(i * 2 + 1, p.rotula.clone().addScaledVector(o, 0.8), p.tobillo.clone().addScaledVector(o, 0.6), 0.012);
      this.juntas.bola(i * 3, p.rodilla, 0.098 * K);
      this.juntas.bola(i * 3 + 1, p.rotula, 0.07 * K);
      this.juntas.bola(i * 3 + 2, p.tobillo, 0.066 * K);
      this.pies.bola(i, p.pie, 0.045 + Math.max(0, p.peso - 0.55) * 0.05);
      const fuera = new Vector3().subVectors(p.pie, p.cadera).cross(p.polo).normalize();
      for (let k = 0; k < 6; k++) {
        const base = p.rotula.clone().lerp(p.tobillo, 0.2 + (k >> 1) * 0.28);
        this.puas.pon(i * 6 + k, base, base.clone().addScaledVector(fuera, k % 2 ? 0.17 : -0.17).addScaledVector(o, 0.5), 0.014);
      }
    });
  }

  /** Hilo de luz hacia el destino, solo mientras viaja. */
  private hilar(dt: number, m: Marcha): void {
    const mat = this.hilo.material;
    mat.opacity += (Math.min(1, m.falta / 3) * 0.75 - mat.opacity) * Math.min(1, dt * 5);
    this.hilo.visible = mat.opacity > 0.01;
    if (!m.camina) return;
    mat.color.copy(TONOS[this.tono]);
    const pos = this.hilo.geometry.getAttribute('position');
    const a = m.pos.clone().addScaledVector(m.frente, 0.9);
    const sube = 1 + a.distanceTo(m.nota.pos) * 0.2;
    for (let i = 0; i < N_HILO; i++) {
      const p = arco(a, m.nota.pos, sube, i / (N_HILO - 1), v1);
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    pos.needsUpdate = true;
  }

  private dejarRastro(m: Marcha, terreno: Terreno): void {
    const u = this.huellas.at(-1);
    if (u && Math.hypot(u.x - m.pos.x, u.z - m.pos.z) <= 0.28) return;
    this.huellas.push(new Vector3(m.pos.x, terreno.suelo(m.pos.x, m.pos.z) + 0.1, m.pos.z));
    if (this.huellas.length > N_RASTRO) this.huellas.shift();
    const g = this.rastro.geometry;
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    this.huellas.forEach((p, i) => {
      const k = (i / this.huellas.length) ** 1.6 * 0.8;
      pos.setXYZ(i, p.x, p.y, p.z);
      col.setXYZ(i, ROSA.r * k, ROSA.g * k, ROSA.b * k);
    });
    pos.needsUpdate = col.needsUpdate = true;
    g.setDrawRange(0, this.huellas.length);
  }

  /** Enlaces [[…]] de la nota que lee: se tienden desde ella. */
  private tender(dt: number, m: Marcha): void {
    if (this.notaTendida !== m.nota.path && m.leyendo) {
      this.notaTendida = m.nota.path;
      this.tendido = 0;
    }
    const meta = m.leyendo ? 1 : 0;
    const antes = this.tendido;
    this.tendido += (meta - this.tendido) * Math.min(1, dt * (meta ? 1.8 : 6));
    this.enlaces.material.opacity = this.tendido * (m.reposar ? 0.3 : 0.6);
    this.enlaces.visible = this.tendido > 0.02;
    if (!m.leyendo || antes > 0.99) return;
    const pos = this.enlaces.geometry.getAttribute('position');
    const a = m.nota.pos;
    const cerca = [...m.nota.enlaces].sort((p, q) => p.pos.distanceTo(a) - q.pos.distanceTo(a)).slice(0, N_ENLACES);
    let j = 0;
    for (const { pos: b } of cerca) {
      const sube = 0.8 + a.distanceTo(b) * 0.24;
      for (let i = 0; i < TRAMOS; i++)
        for (const k of [i, i + 1]) {
          const p = arco(a, b, sube, (k / TRAMOS) * this.tendido, v1);
          pos.setXYZ(j++, p.x, p.y, p.z);
        }
    }
    pos.needsUpdate = true;
    this.enlaces.geometry.setDrawRange(0, j);
  }
}
