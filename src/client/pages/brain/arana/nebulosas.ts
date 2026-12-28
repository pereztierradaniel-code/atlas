// Dibujo de las nebulosas: polvo, filamentos y un cúmulo por nota sobre una cáscara oscura que da volumen y tapa lo
// que queda detrás. Solo se encienden las que pisa la araña; las ya visitadas quedan tenues y el resto en gris.

import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Group, LineSegments, Mesh, Points, ShaderMaterial, Vector3, Vector4, type IUniform, type Object3D, type PerspectiveCamera } from 'three';
import { seeded, topFolder } from '../graph';
import type { Marcha } from './marcha';
import { ruido, type Terreno, type Zona } from './terreno';

const TAU = Math.PI * 2;
const GRIS = 'vec3(.38,.45,.56)';

const VERT = `attribute float aB; attribute float aS; uniform float uPx; uniform vec3 uAr; uniform vec3 uNo; uniform float uNoF; uniform vec4 uPie[8]; uniform float uT; varying float vB; varying float vN; varying float vD;
void main(){ vec3 p=position; float pie=0.; for(int i=0;i<8;i++){ vec3 q=p-uPie[i].xyz; pie+=uPie[i].w*exp(-dot(q,q)*5.); }
 vec3 dn=p-uNo; float no=uNoF*exp(-dot(dn,dn)*.55); vec3 da=p-uAr; vN=min(1.6,exp(-dot(da,da)/11.)*.5+pie*1.1+no);
 vec4 m=modelViewMatrix*vec4(p,1.); vD=-m.z; vB=aB*(.8+.2*sin(uT*1.4+p.x*3.+p.z*5.)); gl_Position=projectionMatrix*m; gl_PointSize=clamp(aS*uPx*(1.+vN*.55)/vD,1.,80.); }`;
const FRAG = `uniform vec3 uC; uniform float uL; uniform float uF; uniform float uNi; uniform float uCe; varying float vB; varying float vN; varying float vD;
void main(){ float a=1.;
#ifdef PUNTO
 float d=length(gl_PointCoord-.5)*2.; if(d>1.) discard; a=smoothstep(1.,.35,d);
#endif
 vec3 c=mix(${GRIS},uC,min(1.,uL*1.7)); c=mix(c,vec3(1.),clamp(vN*uL*.4,0.,.75));
 gl_FragColor=vec4(c*vB*a*uF*exp(-max(0.,vD-uCe)*uNi)*(.36+uL*.62+vN*uL*1.15),1.); }`;
const VERT_CASCARA = `varying vec3 vP; varying vec3 vN2; varying vec3 vV; void main(){ vP=position; vN2=normalMatrix*normal; vec4 m=modelViewMatrix*vec4(position,1.); vV=m.xyz; gl_Position=projectionMatrix*m; }`;
const FRAG_CASCARA = `uniform vec3 uC; uniform vec3 uAr; uniform float uL; uniform float uF; uniform float uNi; uniform float uCe; varying vec3 vP; varying vec3 vN2; varying vec3 vV;
void main(){ vec3 n=normalize(vN2); float f=1.-abs(dot(n,normalize(-vV))); float dif=max(0.,dot(n,normalize(vec3(-.4,.7,.5)))); float d=distance(vP,uAr);
 vec3 c=mix(${GRIS},uC,min(1.,uL*1.7)); vec3 col=vec3(.006,.010,.020)+uF*c*(dif*(.012+.05*uL)+pow(f,3.)*(.03+.13*uL)+exp(-d*d/9.)*uL*.06);
 gl_FragColor=vec4(col*exp(-max(0.,length(vV)-uCe)*uNi),.86); }`;

type Comun = Record<'uPx' | 'uNoF' | 'uT' | 'uNi' | 'uCe', IUniform<number>> & Record<'uAr' | 'uNo', IUniform<Vector3>> & { uPie: IUniform<Vector4[]> };

function geometria(pos: number[], brillo: number[], tamano?: number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('aB', new Float32BufferAttribute(brillo, 1));
  g.setAttribute('aS', new Float32BufferAttribute(tamano ?? new Float32Array(brillo.length).fill(1), 1));
  return g;
}

const cercanas = (t: Terreno, b: Zona) => t.zonas.filter((q) => q !== b && Math.hypot(q.x - b.x, q.z - b.z) < (q.r + b.r) * 1.25);

function construir(t: Terreno, b: Zona): { polvo: BufferGeometry; hilos: BufferGeometry; nodos: BufferGeometry; cascara: BufferGeometry } {
  const r = seeded(b.semilla + 5);
  const P: number[] = [];
  const PB: number[] = [];
  const PS: number[] = [];
  const L: number[] = [];
  const LB: number[] = [];
  const punto = (v: Vector3, brillo: number, tamano: number) => {
    P.push(v.x, v.y, v.z);
    PB.push(brillo);
    PS.push(tamano);
  };
  const vecinas = cercanas(t, b);
  const tapado = (v: Vector3) => vecinas.some((q) => t.altura(q, v.x, v.z) > t.altura(b, v.x, v.z) + 0.25);

  for (let i = 0; i < 95 * b.r * b.r; i++) {
    const borde = r() < 0.09;
    const v = t.superficie(b, r() * TAU, borde ? 0.97 : Math.sqrt(r()));
    const densidad = ruido(v.x * 0.85, v.z * 0.85, b.semilla % 90);
    if ((!borde && r() > densidad * densidad * 2.6) || tapado(v)) continue;
    v.y += (r() - 0.35) * 0.3;
    if (borde) {
      const e = 1 + r() * r() * 0.16;
      v.x = b.x + (v.x - b.x) * e;
      v.z = b.z + (v.z - b.z) * e;
      v.y -= r() * 0.9;
    }
    punto(v, 0.22 + r() * 0.75, 0.03 + r() * r() * 0.06);
  }

  /** Filamento que serpentea por la superficie. */
  const hebra = (a: number, f: number, da: number, df: number, pasos: number, brillo: number) => {
    let v = t.superficie(b, a, f);
    for (let k = 0; k < pasos; k++) {
      da = (da + (r() - 0.5) * 0.1) * 0.9;
      df = (df + (r() - 0.5) * 0.04) * 0.92;
      a += da;
      f = Math.min(1, Math.max(0.04, f + df));
      const w = t.superficie(b, a, f);
      w.y += (r() - 0.4) * 0.12;
      if (v.distanceTo(w) > 1.3) break;
      if (!tapado(w)) {
        const q = brillo * (1 - (k / pasos) * 0.6);
        L.push(v.x, v.y, v.z, w.x, w.y, w.z);
        LB.push(q, q);
        if (r() < 0.28) punto(w, 0.95, 0.07);
      }
      v = w;
    }
  };
  for (let i = 0; i < 95 + b.r * 9; i++) hebra(r() * TAU, Math.sqrt(r()), (r() - 0.5) * 0.16, (r() - 0.5) * 0.06, 7 + r() * 14, 0.13 + r() * 0.32);

  // cúmulo de cada nota: cuantas más palabras, más filamentos
  for (const n of b.notas) {
    const dx = n.pos.x - b.x;
    const dz = n.pos.z - b.z;
    const a = Math.atan2(dz, dx);
    const f = Math.min(0.98, Math.hypot(dx, dz) / t.radio(b, a));
    const ramas = Math.min(15, 4 + Math.sqrt(n.palabras) / 7);
    for (let i = 0; i < ramas; i++) {
      const g = r() * TAU;
      hebra(a, f, (Math.cos(g) * 0.35) / (b.r * Math.max(0.25, f)), (Math.sin(g) * 0.35) / b.r, 4 + r() * 6, 0.5 + r() * 0.35);
    }
    for (let i = 0; i < ramas * 3; i++) {
      const g = r() * TAU;
      const l = r() * r() * 1.1;
      const x = n.pos.x + Math.cos(g) * l;
      const z = n.pos.z + Math.sin(g) * l;
      if (t.zonaEn(x, z) === b.i) punto(new Vector3(x, t.suelo(x, z) + r() * 0.12, z), 0.95, 0.045 + r() * 0.05);
    }
  }

  const na = 72;
  const nf = 22;
  const C: number[] = [];
  const I: number[] = [];
  for (let j = 0; j <= nf; j++)
    for (let i = 0; i <= na; i++) {
      const v = t.superficie(b, (i / na) * TAU, Math.sin(((j / nf) * Math.PI) / 2) * 0.985);
      C.push(v.x, v.y - 0.13, v.z);
    }
  for (let j = 0; j < nf; j++)
    for (let i = 0; i < na; i++) {
      const q = j * (na + 1) + i;
      I.push(q, q + 1, q + na + 1, q + 1, q + na + 2, q + na + 1);
    }
  const cascara = new BufferGeometry();
  cascara.setAttribute('position', new Float32BufferAttribute(C, 3));
  cascara.setIndex(I);
  cascara.computeVertexNormals();
  const nodos = geometria(
    b.notas.flatMap((n) => n.pos.toArray()),
    b.notas.map(() => APAGADA),
    b.notas.map((n) => 0.15 + Math.min(0.17, Math.sqrt(n.palabras) / 420)),
  );
  return { polvo: geometria(P, PB, PS), hilos: geometria(L, LB), nodos, cascara };
}

const APAGADA = 1.1;
const LEIDA = 2.4;

interface Pieza {
  /** Lo que determina su dibujo: si no cambia, la pieza se aprovecha al rehacer el mundo. */
  firma: string;
  zona: Zona;
  centro: Vector3;
  objetos: Object3D[];
  materiales: ShaderMaterial[];
  nodos: BufferGeometry;
}

const medidas = (z: Zona) => [z.key, z.x, z.y, z.z, z.r].join();
const firmaPieza = (t: Terreno, b: Zona) =>
  [medidas(b), ...cercanas(t, b).map(medidas), ...b.notas.map((n) => `${n.path}@${n.pos.x},${n.pos.z}`)].join('|');

export class Nebulosas {
  readonly grupo = new Group();
  /** Luz de cada zona: 1 la que pisa, 0,2 visitada, 0 sin visitar. */
  readonly luz: number[];
  readonly visitada: boolean[];
  private readonly piezas: Pieza[];
  private foco: string | null = null;
  private readonly fondo: Points;
  private readonly comun: Comun;

  /** `anterior`: se aprovechan sus piezas que siguen igual; las demás quedan en su grupo para soltarlas. */
  constructor(
    private readonly terreno: Terreno,
    anterior?: Nebulosas,
  ) {
    this.comun = anterior?.comun ?? {
      uPx: { value: 600 },
      uAr: { value: new Vector3() },
      uNo: { value: new Vector3() },
      uNoF: { value: 0 },
      uPie: { value: Array.from({ length: 8 }, () => new Vector4()) },
      uT: { value: 0 },
      uNi: { value: 0.03 },
      uCe: { value: 10 },
    };
    const previas = new Map(anterior?.piezas.map((p) => [p.zona.key, p]));
    const iPrevia = (z: Zona) => previas.get(z.key)?.zona.i ?? -1;
    this.luz = terreno.zonas.map((z) => anterior?.luz[iPrevia(z)] ?? 0);
    this.visitada = terreno.zonas.map((z) => anterior?.visitada[iPrevia(z)] ?? false);
    this.piezas = terreno.zonas.map((zona) => {
      const firma = firmaPieza(terreno, zona);
      const previa = previas.get(zona.key);
      if (previa?.firma === firma) {
        this.grupo.add(...previa.objetos);
        return { ...previa, zona };
      }
      const g = construir(terreno, zona);
      const cascara = new ShaderMaterial({ transparent: true, vertexShader: VERT_CASCARA, fragmentShader: FRAG_CASCARA, uniforms: this.uniformes(zona.color) });
      const polvo = this.material(zona.color, true);
      const hilos = this.material(zona.color, false);
      const nodos = this.material(zona.color, true);
      const objetos = [new Mesh(g.cascara, cascara), new LineSegments(g.hilos, hilos), new Points(g.polvo, polvo), new Points(g.nodos, nodos)];
      this.grupo.add(...objetos);
      return { firma, zona, centro: new Vector3(zona.x, zona.y, zona.z), objetos, materiales: [cascara, polvo, hilos, nodos], nodos: g.nodos };
    });
    this.fondo = anterior?.fondo ?? this.polvoSuelto();
    this.grupo.add(this.fondo);
  }

  private polvoSuelto(): Points {
    const r = seeded(5);
    const P: number[] = [];
    const B: number[] = [];
    const S: number[] = [];
    for (let i = 0; i < 1500; i++) {
      P.push((r() - 0.5) * 110, -9 + r() * 15, (r() - 0.5) * 90);
      B.push(0.1 + r() * 0.25);
      S.push(0.03 + r() * 0.05);
    }
    const fondo = new Points(geometria(P, B, S), this.material(new Color('#8fb0ff'), true));
    fondo.renderOrder = -1;
    return fondo;
  }

  private uniformes(color: Color) {
    return { ...this.comun, uC: { value: color }, uL: { value: 0 }, uF: { value: 1 } };
  }
  private material(color: Color, punto: boolean): ShaderMaterial {
    return new ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, defines: punto ? { PUNTO: 1 } : {}, uniforms: this.uniformes(color) });
  }

  /** Las notas ya leídas brillan más y su estructura queda tenue en su color. */
  marcarLeidas(rutas: ReadonlySet<string>): void {
    for (const p of this.piezas) {
      const brillo = p.nodos.getAttribute('aB');
      p.zona.notas.forEach((n, k) => {
        const leida = rutas.has(n.path);
        if (leida) this.visitada[p.zona.i] = true;
        brillo.setX(k, leida ? LEIDA : APAGADA);
      });
      brillo.needsUpdate = true;
    }
  }

  /** Carpeta elegida arriba: las demás estructuras se atenúan. */
  enfocar(carpeta: string | null): void {
    this.foco = carpeta;
    for (const p of this.piezas) {
      const dentro = carpeta === null || p.zona.notas.some((n) => topFolder(n.path.split('/').slice(0, -1).join('/')) === carpeta);
      for (const m of p.materiales) m.uniforms.uF!.value = dentro ? 1 : 0.3;
    }
  }
  get enfocada(): string | null {
    return this.foco;
  }

  actualizar(dt: number, m: Marcha): void {
    const c = this.comun;
    c.uT.value = m.tiempo;
    c.uAr.value.copy(m.pos);
    const pisa = new Set<number>();
    m.patas.forEach((p, i) => {
      c.uPie.value[i]!.set(p.pie.x, p.pie.y, p.pie.z, p.peso);
      if (p.t >= 1) pisa.add(this.terreno.zonaEn(p.pie.x, p.pie.z));
    });
    c.uNo.value.lerp(m.nota.pos, 1 - Math.exp(-dt * 6));
    const brilla = m.leyendo ? (m.reposar ? 0.45 : 0.75 + 0.35 * Math.sin(m.tiempo * 4)) : 0;
    c.uNoF.value += (brilla - c.uNoF.value) * Math.min(1, dt * 4);
    for (const { zona, materiales } of this.piezas) {
      const i = zona.i;
      if (pisa.has(i)) this.visitada[i] = true;
      const meta = pisa.has(i) ? 1 : this.visitada[i] ? 0.2 : 0;
      this.luz[i]! += (meta - this.luz[i]!) * (1 - Math.exp(-dt * (meta === 1 ? 3 : 0.8)));
      for (const mat of materiales) mat.uniforms.uL!.value = this.luz[i]!;
    }
  }

  /** De la más lejana a la más cercana, para que unas tapen a otras. */
  ordenar(cam: PerspectiveCamera, px: number, dist: number): void {
    this.comun.uPx.value = px;
    this.comun.uCe.value = dist;
    this.comun.uNi.value = 0.75 / (dist + 5);
    this.piezas.sort((a, b) => cam.position.distanceToSquared(b.centro) - cam.position.distanceToSquared(a.centro));
    this.piezas.forEach((p, k) => p.objetos.forEach((o, j) => (o.renderOrder = k * 4 + j)));
  }
}
