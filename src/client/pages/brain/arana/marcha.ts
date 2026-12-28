// Cómo se mueve la araña: camina por el terreno con pies plantados en nodos, marcha alterna (cuatro patas sostienen
// mientras las otras cuatro avanzan) y patas articuladas por cinemática inversa. Lógica pura, sin dibujo.

import { MathUtils, Matrix4, Quaternion, Vector3, type CatmullRomCurve3 } from 'three';
import { trama, type Nota, type Terreno } from './terreno';

/** Tamaño de la araña (1 ≈ 1 unidad de mundo). */
export const K = 1.08;
const FEMUR = 1.35 * K;
const TIBIA = 2.2 * K;
export const ALCANCE = FEMUR + TIBIA;
const ANGULOS = [30, 68, 110, 150].map((g) => (g * Math.PI) / 180);
const ALCANCES = [2.6, 2.15, 2.15, 2.7];
const ARRIBA = new Vector3(0, 1, 0);

export interface Pata {
  i: number;
  /** -1 izquierda, 1 derecha; `k` = 0 delantera … 3 trasera. */
  lado: number;
  k: number;
  grupo: number;
  de: Vector3;
  a: Vector3;
  /** Avance del paso: < 1 en el aire, 1 apoyada. */
  t: number;
  dur: number;
  sube: number;
  /** Está palpando la nota, no sosteniendo. */
  toca: boolean;
  /** Peso sobre el nodo que pisa (lo enciende). */
  peso: number;
  cadera: Vector3;
  rodilla: Vector3;
  rotula: Vector3;
  tobillo: Vector3;
  pie: Vector3;
  polo: Vector3;
}

export class Marcha {
  readonly pos = new Vector3();
  readonly dir = new Vector3(0.7, 0, 0.7).normalize();
  readonly arriba = new Vector3(0, 1, 0);
  readonly lado = new Vector3(1, 0, 0);
  readonly frente = new Vector3(0, 0, 1);
  readonly giro = new Quaternion();
  readonly patas: Pata[];
  nota: Nota;
  leyendo = true;
  reposar = false;
  /** 0 de pie … 1 agachada. */
  reposo = 0;
  vel = 0;
  /** Distancia recorrida en el camino actual y la que falta. */
  s = 0;
  tiempo = 0;
  alLlegar: ((n: Nota) => void) | null = null;
  alPisar: ((p: Vector3, fuerza: number) => void) | null = null;
  private curva: CatmullRomCurve3 | null = null;
  private largo = 1;
  private meta = 0;
  private vmax = 2;
  /** Cambia de sitio porque el mundo se ha rehecho, no por una lectura: al llegar sigue descansando. */
  private mudanza = false;

  constructor(
    private terreno: Terreno,
    nota: Nota,
    private readonly azar: () => number = Math.random,
  ) {
    this.nota = nota;
    this.patas = Array.from({ length: 8 }, (_, i) => ({
      i,
      lado: i < 4 ? -1 : 1,
      k: i % 4,
      grupo: ((i % 4) + (i < 4 ? 0 : 1)) % 2,
      de: new Vector3(),
      a: new Vector3(),
      t: 1,
      dur: 0.27,
      sube: 0.5,
      toca: false,
      peso: 0.55,
      cadera: new Vector3(),
      rodilla: new Vector3(),
      rotula: new Vector3(),
      tobillo: new Vector3(),
      pie: new Vector3(),
      polo: new Vector3(),
    }));
    this.colocar(nota);
  }

  get camina(): boolean {
    return this.curva !== null;
  }
  get falta(): number {
    return this.curva ? this.meta - this.s : 0;
  }

  /** Aparece junto a la nota, ya apoyada. */
  colocar(nota: Nota): void {
    this.nota = nota;
    this.curva = null;
    this.mudanza = false;
    this.vel = 0;
    this.leyendo = true;
    this.pos.set(nota.pos.x - this.dir.x * 1.35 * K, 0, nota.pos.z - this.dir.z * 1.35 * K);
    this.arriba.copy(this.normal());
    this.orientar();
    this.pos.y = this.terreno.suelo(this.pos.x, this.pos.z) + 0.9 * K;
    for (const p of this.patas) {
      p.pie.copy(this.ideal(p, 0));
      p.a.copy(p.pie);
      p.t = 1;
      p.toca = false;
    }
    this.articular();
  }

  /** El mundo se ha rehecho: la araña sigue donde estaba y va a su nota si se ha movido. */
  cambiarTerreno(terreno: Terreno, nota: Nota): void {
    this.terreno = terreno;
    for (const p of this.patas) {
      p.pie.y = terreno.suelo(p.pie.x, p.pie.z) + 0.03;
      p.t = 1;
    }
    const descansaba = this.reposar || this.mudanza;
    const cerca = Math.hypot(nota.pos.x - this.pos.x, nota.pos.z - this.pos.z) < 2.4;
    if (cerca && !this.curva) {
      this.nota = nota;
      this.reposar = descansaba;
    } else {
      this.ve(nota);
      if (!descansaba) return;
      if (this.curva) this.mudanza = true;
      else this.reposar = true;
    }
  }

  /** Echa a andar hacia una nota. */
  ve(nota: Nota): void {
    this.nota = nota;
    this.mudanza = false;
    this.leyendo = false;
    this.reposar = false;
    for (const p of this.patas) p.toca = false;
    if (Math.hypot(nota.pos.x - this.pos.x, nota.pos.z - this.pos.z) < 1.9) {
      this.llegar();
      return;
    }
    // se para con la nota justo delante de las patas delanteras
    this.curva = this.terreno.camino(this.pos, nota.pos);
    this.largo = this.curva.getLength();
    this.meta = Math.max(0.1, this.largo - 1.35 * K);
    this.s = 0;
    this.vmax = Math.min(5.2, 2 + this.largo * 0.13);
  }

  private llegar(): void {
    this.curva = null;
    this.leyendo = true;
    this.reposar = this.mudanza;
    this.mudanza = false;
    this.alLlegar?.(this.nota);
  }

  private normal(): Vector3 {
    const { x, z } = this.pos;
    const e = 1.2;
    const h = (a: number, b: number) => this.terreno.suelo(a, b);
    return new Vector3(h(x - e, z) - h(x + e, z), 2 * e, h(x, z - e) - h(x, z + e)).normalize().lerp(ARRIBA, 0.3).normalize();
  }

  private orientar(): void {
    this.lado.crossVectors(this.arriba, this.dir).normalize();
    this.frente.crossVectors(this.lado, this.arriba).normalize();
    this.giro.setFromRotationMatrix(new Matrix4().makeBasis(this.lado, this.arriba, this.frente));
  }

  /** Dónde debería pisar la pata ahora: el nodo más lejano de los cómodos al que de verdad llega. */
  private ideal(p: Pata, adelanto: number): Vector3 {
    const r = ALCANCES[p.k]! * K * (1 + this.reposo * 0.1);
    let mejor: Vector3 | null = null;
    let dm = Infinity;
    for (const f of [1, 0.82, 0.64, 0.46]) {
      const x = Math.sin(ANGULOS[p.k]!) * r * f * p.lado;
      const z = Math.cos(ANGULOS[p.k]!) * r * f + adelanto * f;
      const n = this.terreno.apoyo(this.pos.x + this.frente.x * z + this.lado.x * x, this.pos.z + this.frente.z * z + this.lado.z * x);
      const d = n.distanceTo(this.pos);
      if (d < ALCANCE * 0.86) return n;
      if (d < dm) [dm, mejor] = [d, n];
    }
    return mejor!;
  }

  private paso(p: Pata, a: Vector3, dur: number, sube: number, espera = 0): void {
    p.de.copy(p.pie);
    p.a.copy(a);
    p.dur = dur;
    p.sube = sube;
    p.t = -espera;
  }

  actualizar(dt: number): void {
    this.tiempo += dt;
    const giro = this.avanzar(dt);
    this.reposo += ((this.reposar ? 1 : 0) - this.reposo) * Math.min(1, dt * 1.6);
    this.arriba.lerp(this.normal(), Math.min(1, dt * 4.5)).normalize();
    this.orientar();
    const respira = Math.sin(this.tiempo * 1.7) * 0.03;
    const medio = this.patas.reduce((s, p) => s + p.pie.y, 0) / 8;
    const alto = Math.max(medio + 0.8 * K, this.terreno.suelo(this.pos.x, this.pos.z) + 0.6 * K) - this.reposo * 0.26 + respira;
    this.pos.y += (alto - this.pos.y) * Math.min(1, dt * 7);
    this.decidirPasos(dt, giro);
    this.moverPies(dt);
    this.articular();
  }

  /** Avanza por el camino; devuelve lo rápido que está girando. */
  private avanzar(dt: number): number {
    if (!this.curva) {
      this.vel *= Math.exp(-dt * 6);
      return 0;
    }
    const aire = this.patas.filter((p) => p.t < 1).length;
    const d = this.curva.getTangentAt(Math.min(1, (this.s + 0.5) / this.largo));
    d.y = 0;
    d.normalize();
    const alineada = this.dir.dot(d);
    const quiere = Math.min(this.vmax, 0.35 + this.falta * 1.5) * Math.max(0.06, alineada) - aire * 0.06;
    this.vel += (Math.max(0.1, quiere) - this.vel) * Math.min(1, dt * 3.5);
    const angulo = Math.atan2(this.dir.x * d.z - this.dir.z * d.x, alineada);
    const giro = MathUtils.clamp(angulo * 3.2, -2.4, 2.4);
    this.dir.applyAxisAngle(ARRIBA, -giro * dt).normalize();
    this.s = Math.min(this.meta, this.s + this.vel * dt);
    const p = this.curva.getPointAt(this.s / this.largo);
    this.pos.x = p.x;
    this.pos.z = p.z;
    if (this.falta < 0.03) this.llegar();
    return Math.abs(giro);
  }

  private decidirPasos(dt: number, giro: number): void {
    const quieta = !this.curva;
    const enAire = this.patas.some((p) => p.t < 1 && !p.toca);
    let salen = false;
    for (const g of [0, 1]) {
      if (enAire || salen) break;
      const mias = this.patas.filter((p) => p.grupo === g && !p.toca);
      const error = (p: Pata) => {
        const i = this.ideal(p, 0);
        return Math.hypot(i.x - p.pie.x, i.z - p.pie.z) + (p.pie.distanceTo(p.cadera) > ALCANCE * 0.95 ? 1 : 0);
      };
      if (Math.max(0, ...mias.map(error)) <= (quieta ? 0.48 : 0.62)) continue;
      salen = true;
      const dur = MathUtils.clamp(0.62 / Math.max(1.6, this.vel + giro), 0.13, 0.3);
      for (const p of mias) this.paso(p, this.ideal(p, quieta ? 0 : 0.22 + this.vel * 0.2), dur, 0.5, 0.17 * trama(p.i, Math.floor(this.s * 3)));
    }
    // una pata que ya no llega se recoloca sola, siempre que queden al menos cinco apoyadas
    for (const p of this.patas)
      if (p.t >= 1 && p.pie.distanceTo(p.cadera) > ALCANCE * 0.97 && this.patas.filter((o) => o.t >= 1).length > 5) {
        this.paso(p, this.ideal(p, this.vel * 0.12), 0.14, 0.35);
        p.toca = false;
      }
    // leer: las patas delanteras palpan los nodos de la nota
    if (!this.leyendo || this.reposar || !quieta || enAire || salen) return;
    for (const p of this.patas) {
      if (p.k !== 0 || p.t < 1 || this.azar() >= dt * 2.6 || this.patas.some((o) => o.toca && o.t < 0.6)) continue;
      const a = this.azar() * Math.PI * 2;
      const l = this.azar() * 0.55;
      const { x, z } = this.nota.pos;
      this.paso(p, this.terreno.apoyo(x + Math.cos(a) * l + this.lado.x * p.lado * 0.35, z + Math.sin(a) * l + this.lado.z * p.lado * 0.35), 0.34, 0.36);
      p.toca = true;
    }
  }

  private moverPies(dt: number): void {
    for (const p of this.patas) {
      if (p.t >= 1) {
        p.peso += (0.55 - p.peso) * Math.min(1, dt * 4);
        continue;
      }
      p.t = Math.min(1, p.t + dt / p.dur);
      const k = Math.max(0, p.t);
      p.pie.lerpVectors(p.de, p.a, suavizar(k));
      p.pie.y += Math.sin(k * Math.PI) * p.sube * K;
      p.peso = k < 1 ? 0 : 1.6;
      if (k === 1) {
        p.pie.copy(p.a);
        this.alPisar?.(p.pie, p.toca ? 1.25 : 1);
        continue;
      }
      const l = p.pie.distanceTo(this.pos);
      if (l > ALCANCE * 1.02) p.pie.sub(this.pos).multiplyScalar((ALCANCE * 1.02) / l).add(this.pos);
    }
  }

  /** Cadera → rodilla → pie: la rodilla sale del triángulo de los dos huesos, siempre hacia arriba. */
  private articular(): void {
    for (const p of this.patas) {
      const a = ANGULOS[p.k]!;
      p.cadera.set(Math.sin(a) * 0.42 * p.lado * K, -0.03 * K, (Math.cos(a) * 0.36 + 0.2) * K).applyQuaternion(this.giro).add(this.pos);
      const v = new Vector3().subVectors(p.pie, p.cadera);
      const d = MathUtils.clamp(v.length(), 0.01, ALCANCE * 0.985);
      v.normalize();
      const x = (FEMUR * FEMUR - TIBIA * TIBIA + d * d) / (2 * d);
      const h = Math.sqrt(Math.max(0.02, FEMUR * FEMUR - x * x));
      p.polo.copy(this.arriba).addScaledVector(v, -this.arriba.dot(v)).normalize();
      p.rodilla.copy(p.cadera).addScaledVector(v, x).addScaledVector(p.polo, h);
      p.rotula.lerpVectors(p.rodilla, p.pie, 0.15).addScaledVector(p.polo, 0.05 * K).addScaledVector(v, 0.08 * K);
      p.tobillo.lerpVectors(p.rodilla, p.pie, 0.63).addScaledVector(v, 0.13 * K).addScaledVector(p.polo, 0.07 * K);
    }
  }
}

const suavizar = (t: number) => t * t * (3 - 2 * t);
