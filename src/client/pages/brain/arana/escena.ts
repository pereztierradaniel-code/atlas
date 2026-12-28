// Pantalla 3D de la araña: une terreno, nebulosas y araña, mueve la cámara, coloca las etiquetas y decide cuándo pintar.
// No sabe nada de React; BrainGraph la crea, le pasa los datos y la cierra.

import { HalfFloatType, MathUtils, Mesh, NeutralToneMapping, Color, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderTarget, WebGLRenderer, type Material, type Object3D } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { GraphNote } from '../graph';
import { Cuerpo, type Tono } from './cuerpo';
import { Marcha } from './marcha';
import { Nebulosas } from './nebulosas';
import { Terreno, firmaDe, type Disposicion, type Nota, type Zona } from './terreno';

export type Distancia = 'cerca' | 'media' | 'todo';
const DIST: Record<Distancia, number> = { cerca: 9.5, media: 15.5, todo: 60 };
/** Segundos leyendo antes de agacharse a descansar. */
const LECTURA = 7;
/** Densidad de píxeles: empieza en la mayor y baja sola si el equipo no llega. */
const DPR_MIN = 0.65;
const VENTANA = 40;

export interface OpcionesEscena {
  disposicion: Disposicion;
  /** Acerca o aleja la vista (la ventana del Inicio es más pequeña). */
  escala: number;
  reducido: boolean;
  alElegir: (path: string) => void;
  /** La tarjeta gráfica ha dejado de responder y no vuelve. */
  alPerder: () => void;
}

interface Etiqueta {
  el: HTMLElement;
  zona?: Zona;
  nota?: Nota;
  w: number;
  h: number;
  ver: boolean;
}
type Caja = [x: number, y: number, w: number, h: number];

function soltar(raiz: Object3D): void {
  raiz.traverse((o) => {
    const m = o as Mesh;
    m.geometry?.dispose();
    for (const mat of ([] as Material[]).concat(m.material ?? [])) {
      (mat as Material & { matcap?: { dispose(): void } | null }).matcap?.dispose();
      mat.dispose();
    }
    (o as Object3D & { dispose?: () => void }).dispose?.();
  });
}

export class EscenaArana {
  private readonly lienzo = document.createElement('canvas');
  private readonly rotulos = document.createElement('div');
  private readonly globo = document.createElement('div');
  private readonly ren: WebGLRenderer;
  private readonly comp: EffectComposer;
  private readonly brillo: UnrealBloomPass;
  private readonly escena = new Scene();
  private readonly cam = new PerspectiveCamera(38, 1.6, 0.1, 260);
  private readonly cuerpo = new Cuerpo();
  private readonly limpiar = new AbortController();
  private readonly ojo: IntersectionObserver;
  private readonly medidor: ResizeObserver;
  private terreno: Terreno | null = null;
  private nubes: Nebulosas | null = null;
  private marcha: Marcha | null = null;
  private firma = '';
  private leidas: ReadonlySet<string> = new Set();
  private foco: string | null = null;
  private destino: string | null = null;
  private leyendoDesde = 0;

  private W = 0;
  private H = 0;
  private dpr = Math.min(window.devicePixelRatio || 1, 1.25);
  private dprMax = this.dpr;
  /** Bajada a prueba: si no va más rápido, se deshace. */
  private bajada: { dpr: number; media: number } | null = null;
  private subida = false;
  private sinBajar = false;
  private holgura = 0;
  private seguida = false;
  private quietaDesde = 0;
  private porTallar = false;
  private porSoltar: Object3D[] = [];
  private cerrada = false;
  private espera = 0;
  private aLaVista = true;
  private raf = 0;
  private antes = 0;
  private ultimo = 0;
  private cuadros = 0;
  private lento = 0;
  private sucio = true;

  private modo: Distancia = 'media';
  private distM: number;
  private dist: number;
  private giro = 0.45;
  private giroM = 0.45;
  private alto = 0.92;
  private altoM = 0.92;
  private readonly mira = new Vector3();
  private readonly centro = new Vector3();
  private radioMundo = 20;

  private raton: [number, number] | null = null;
  private arrastre: [number, number] | null = null;
  private puntero = -1;
  private movido = 0;
  private deZona: Etiqueta[] = [];
  private readonly deNota = new Map<string, Etiqueta>();
  private zonaActiva = 0;
  private proximaEtiqueta = 0;

  constructor(
    private readonly caja: HTMLElement,
    private readonly op: OpcionesEscena,
  ) {
    // puede lanzar si el navegador no tiene WebGL: lo recoge BrainGraph
    this.ren = new WebGLRenderer({ canvas: this.lienzo, powerPreference: 'high-performance' });
    try {
      this.ren.toneMapping = NeutralToneMapping;
      this.escena.background = new Color('#02040b');
      this.escena.add(this.cuerpo.grupo);
      this.comp = new EffectComposer(this.ren, new WebGLRenderTarget(8, 8, { type: HalfFloatType, samples: 2 }));
      this.brillo = new UnrealBloomPass(new Vector2(8, 8), 0.34, 0.45, 0.62);
      this.comp.addPass(new RenderPass(this.escena, this.cam));
      this.comp.addPass(this.brillo);
      this.comp.addPass(new OutputPass());
      this.distM = DIST.media * op.escala;
      this.dist = this.distM * (op.reducido ? 1 : 1.6);

      this.lienzo.setAttribute('role', 'img');
      this.rotulos.className = 'arana-rotulos';
      this.rotulos.setAttribute('aria-hidden', 'true');
      this.globo.className = 'arana-globo';
      this.globo.hidden = true;
      this.rotulos.append(this.globo);
      caja.append(this.lienzo, this.rotulos);
      this.escuchar();
      this.medidor = new ResizeObserver(() => this.medir());
      this.medidor.observe(caja);
      this.ojo = new IntersectionObserver((entradas) => {
        this.aLaVista = entradas.at(-1)?.isIntersecting ?? true;
        this.sucio = true;
      });
      this.ojo.observe(caja);
      this.medir();
      this.raf = requestAnimationFrame(this.bucle);
    } catch (e) {
      this.limpiar.abort();
      this.ren.dispose();
      this.ren.forceContextLoss();
      this.lienzo.remove();
      this.rotulos.remove();
      throw e;
    }
  }

  /* ---------- lo que le dice la página ---------- */

  /** Devuelve la colocación si se ha rehecho el mundo (para guardarla). */
  ponerNotas(notes: GraphNote[]): Disposicion | null {
    const firma = firmaDe(notes);
    if (this.terreno && firma === this.firma) {
      const enlaces = () => this.marcha?.nota.enlaces.map((n) => n.path).join('|');
      const antes = enlaces();
      this.terreno.actualizarDatos(notes);
      if (enlaces() !== antes) this.cuerpo.refrescarEnlaces();
      this.sucio = true;
      for (const [path, e] of this.deNota) if (e.nota && e.nota.titulo !== e.el.textContent) this.quitarNota(path);
      return null;
    }
    this.firma = firma;
    const terreno = new Terreno(notes, this.op.disposicion, this.terreno ?? undefined);
    const nubes = new Nebulosas(terreno, this.nubes ?? undefined);
    if (this.nubes) {
      this.escena.remove(this.nubes.grupo);
      this.porSoltar.push(this.nubes.grupo); // tras pintar el nuevo, para no recompilar los sombreadores
    }
    this.terreno = terreno;
    this.nubes = nubes;
    this.escena.add(nubes.grupo);
    nubes.marcarLeidas(this.leidas);
    nubes.enfocar(this.foco);
    this.centro.set(0, 0, 0);
    for (const z of terreno.zonas) this.centro.add(new Vector3(z.x, 0, z.z).divideScalar(terreno.zonas.length));
    this.radioMundo = Math.max(...terreno.zonas.map((z) => Math.hypot(z.x - this.centro.x, z.z - this.centro.z) + z.r));
    this.rehacerEtiquetas();
    const nota = terreno.nota(this.destino ?? '') ?? terreno.nota(this.marcha?.nota.path ?? '') ?? (this.marcha ? terreno.cercana(this.marcha.pos) : terreno.notas[0]!);
    if (this.marcha) {
      this.cuerpo.borrarRastro();
      this.marcha.cambiarTerreno(terreno, nota);
      if (this.op.reducido) this.aparecer(nota);
    } else {
      this.marcha = new Marcha(terreno, nota);
      this.marcha.alPisar = (p, f) => this.cuerpo.pisada(p, this.marcha!.arriba, f);
      this.marcha.alLlegar = () => (this.leyendoDesde = this.marcha!.tiempo);
      this.marcha.reposar = true;
      this.mira.copy(this.marcha.pos);
    }
    if (this.modo === 'todo') this.alejar('todo');
    this.sucio = true;
    return terreno.disposicion();
  }

  /** Colocada en la nota y descansando, sin caminar hasta allí. */
  private aparecer(nota: Nota): void {
    const m = this.marcha!;
    m.colocar(nota);
    m.reposar = true;
    m.reposo = 1;
    this.mira.copy(m.pos);
    this.cuerpo.borrarRastro();
  }

  /** Manda la araña a una nota: andando o, con `alMomento`, apareciendo allí. */
  irA(path: string, tono: Tono, alMomento = false): void {
    const nota = this.terreno?.nota(path);
    this.cuerpo.tono = tono;
    if (!nota || !this.marcha) return;
    const nueva = this.destino !== path;
    this.destino = path;
    if (alMomento || this.op.reducido) {
      if (nueva || this.marcha.nota !== nota || this.marcha.camina) this.aparecer(nota);
    } else if (this.marcha.nota !== nota) this.marcha.ve(nota);
    else if (!this.marcha.camina) {
      // otra lectura o edición de la misma nota: vuelve a palparla
      this.marcha.reposar = false;
      this.leyendoDesde = this.marcha.tiempo;
    }
    this.sucio = true;
  }

  ponerLeidas(rutas: ReadonlySet<string>): void {
    this.leidas = rutas;
    this.nubes?.marcarLeidas(rutas);
    this.proximaEtiqueta = 0;
    this.sucio = true;
  }
  enfocar(carpeta: string | null): void {
    this.foco = carpeta;
    this.nubes?.enfocar(carpeta);
    this.sucio = true;
  }
  alejar(d: Distancia): void {
    this.modo = d;
    this.distM = d === 'todo' ? Math.max(24, this.radioMundo * 2.85) : DIST[d] * this.op.escala;
    this.altoM = d === 'todo' ? 1.15 : Math.min(this.altoM, 0.92);
    this.sucio = true;
  }
  describir(texto: string): void {
    this.lienzo.setAttribute('aria-label', texto);
  }

  cerrar(): void {
    if (this.cerrada) return;
    this.cerrada = true;
    clearTimeout(this.espera);
    cancelAnimationFrame(this.raf);
    this.limpiar.abort();
    this.medidor.disconnect();
    this.ojo.disconnect();
    for (const o of [...this.porSoltar, this.escena]) soltar(o);
    for (const p of this.comp.passes) p.dispose();
    this.comp.dispose();
    this.ren.dispose();
    this.ren.forceContextLoss();
    this.lienzo.remove();
    this.rotulos.remove();
  }

  /* ---------- tamaño, ratón y dedo ---------- */

  private medir(): void {
    const w = this.caja.clientWidth;
    const h = this.caja.clientHeight;
    if (!w || !h || (w === this.W && h === this.H)) return;
    this.W = w;
    this.H = h;
    this.porTallar = true; // cambiar el tamaño borra el lienzo: se hace justo antes de pintar
    this.sucio = true;
  }
  private tallar(): void {
    this.porTallar = false;
    const { W, H, dpr } = this;
    this.ren.setPixelRatio(dpr);
    this.ren.setSize(W, H, false);
    this.comp.setPixelRatio(dpr);
    this.comp.setSize(W, H);
    this.brillo.setSize((W * dpr) / 2, (H * dpr) / 2); // el brillo a media resolución: apenas se nota y ahorra mucho
    this.cam.aspect = W / H;
    this.cam.updateProjectionMatrix();
    this.proximaEtiqueta = 0;
  }

  private escuchar(): void {
    const op = { signal: this.limpiar.signal };
    const c = this.lienzo;
    c.addEventListener('webglcontextlost', () => {
      this.espera = window.setTimeout(this.op.alPerder, 5000);
    }, op);
    c.addEventListener('webglcontextrestored', () => {
      clearTimeout(this.espera);
      this.sucio = true;
    }, op);
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      this.puntero = e.pointerId;
      this.arrastre = [e.clientX, e.clientY];
      this.movido = 0;
      if (e.pointerType === 'mouse') c.setPointerCapture(e.pointerId);
    }, op);
    c.addEventListener('pointermove', (e) => {
      if (!e.isPrimary || (this.arrastre && e.pointerId !== this.puntero)) return;
      this.sucio = true;
      if (!this.arrastre) {
        this.raton = [e.offsetX, e.offsetY];
        return;
      }
      const dx = e.clientX - this.arrastre[0];
      const dy = e.clientY - this.arrastre[1];
      this.movido += Math.abs(dx) + Math.abs(dy);
      this.giroM -= dx * 0.006;
      if (e.pointerType === 'mouse') this.altoM = MathUtils.clamp(this.altoM + dy * 0.004, 0.28, 1.5);
      this.arrastre = [e.clientX, e.clientY];
    }, op);
    c.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.puntero || e.button !== 0) return;
      const clic = this.arrastre && this.movido < 6;
      this.arrastre = null;
      const n = clic ? this.notaEn(e.offsetX, e.offsetY, e.pointerType === 'mouse' ? 20 : 30) : null;
      if (n) this.op.alElegir(n.path);
    }, op);
    c.addEventListener('pointercancel', () => (this.arrastre = null), op);
    c.addEventListener('pointerleave', () => {
      this.raton = null;
      this.sucio = true;
    }, op);
    // la rueda sola desplaza la página; con Ctrl (o pellizco en el panel táctil) acerca y aleja
    c.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.distM = MathUtils.clamp(this.distM * Math.exp(e.deltaY * 0.0025), 7, 90);
      this.sucio = true;
    }, { ...op, passive: false });
  }

  /* ---------- bucle ---------- */

  private readonly bucle = (ahora: number): void => {
    this.raf = requestAnimationFrame(this.bucle);
    const m = this.marcha;
    const nubes = this.nubes;
    if (!m || !nubes || !this.terreno || !this.W || !this.aLaVista) return;
    const { reducido } = this.op;
    const activa = this.sucio || m.camina || (m.leyendo && !m.reposar) || Math.abs(this.distM - this.dist) > 0.05;
    if (activa) this.quietaDesde = ahora;
    else {
      this.seguida = false;
      // en reposo bastan ~20 fps, y ~10 al cabo de un rato; con movimiento reducido no hay nada que repintar
      if (reducido || ahora - this.ultimo < (ahora - this.quietaDesde > 20000 ? 100 : 50)) return;
    }
    if (reducido && !this.sucio && ahora - this.ultimo < 250) return;
    if (this.porTallar) this.tallar();
    this.ultimo = ahora;
    const real = (ahora - this.antes) / 1000;
    this.antes = ahora;
    const dt = Math.min(0.05, Math.max(0.001, real));
    this.sucio = false;

    if (m.leyendo && !m.reposar && m.tiempo - this.leyendoDesde > LECTURA) m.reposar = true;
    if (!reducido) m.actualizar(dt);
    this.cuerpo.actualizar(reducido ? 1 : dt, m, this.terreno);
    nubes.actualizar(reducido ? 5 : dt, m);
    const d = this.encuadrar(reducido ? 5 : dt, m);
    nubes.ordenar(this.cam, this.H / (2 * Math.tan((this.cam.fov * Math.PI) / 360)), d);
    this.comp.render();
    for (const o of this.porSoltar.splice(0)) soltar(o);
    this.rotular(ahora, m, nubes);

    if (activa && this.seguida && real < 0.5) this.ajustarCalidad(real);
    this.seguida = activa;
  };

  /** Ajusta la resolución a lo que da el equipo, midiendo solo fotogramas seguidos en movimiento. */
  private ajustarCalidad(real: number): void {
    this.lento += real;
    if (++this.cuadros < VENTANA) return;
    const media = this.lento / VENTANA;
    this.cuadros = this.lento = 0;
    const antes = this.bajada;
    this.bajada = null;
    if (antes && media > antes.media * 0.93) {
      // el límite no era la gráfica (p. ej. 30 fps por ahorro de batería): se recupera la nitidez
      this.sinBajar = true;
      this.dpr = antes.dpr;
    } else if (media > 0.028 && this.dpr > DPR_MIN && !this.sinBajar) {
      this.bajada = { dpr: this.dpr, media };
      this.dpr = Math.max(DPR_MIN, this.dpr * 0.85);
      if (this.subida) this.dprMax = this.dpr; // subir no salió bien: no se vuelve a intentar
      this.holgura = 0;
    } else if (media < 0.019 && this.dpr < this.dprMax && ++this.holgura >= 8) {
      this.dpr = Math.min(this.dprMax, this.dpr / 0.85);
      this.subida = true;
      this.holgura = 0;
    } else return;
    this.porTallar = true;
  }

  /** La cámara sigue siempre a la araña y se abre en los viajes largos. */
  private encuadrar(dt: number, m: Marcha): number {
    const todo = this.modo === 'todo';
    const k = (v: number) => 1 - Math.exp(-dt * v);
    if (!this.arrastre && !this.raton && !m.reposar && !this.op.reducido) this.giroM += dt * (m.camina ? 0.012 : 0.035);
    const abre = todo ? 0 : Math.min(9, m.falta * 0.32);
    this.dist += (this.distM + abre - this.dist) * k(1.6);
    this.giro += (this.giroM - this.giro) * k(7);
    this.alto += (this.altoM - this.alto) * k(7);
    const mira = todo ? this.centro : m.pos.clone().addScaledVector(m.dir, m.camina ? 1 + m.vel * 0.45 : 0.9);
    this.mira.lerp(mira, k(2.4));
    const d = this.dist * Math.max(1, 1.3 / this.cam.aspect);
    this.cam.position.set(this.mira.x + Math.sin(this.giro) * Math.cos(this.alto) * d, this.mira.y + Math.sin(this.alto) * d, this.mira.z + Math.cos(this.giro) * Math.cos(this.alto) * d);
    this.cam.lookAt(this.mira);
    this.cam.updateMatrixWorld();
    return d;
  }

  /* ---------- etiquetas ---------- */

  private readonly v = new Vector3();
  private enPantalla(x: number, y: number, z: number): [number, number, number] {
    this.v.set(x, y, z).project(this.cam);
    return [((this.v.x + 1) / 2) * this.W, ((1 - this.v.y) / 2) * this.H, this.v.z];
  }
  private notaEn(x: number, y: number, radio = 20): Nota | null {
    let mejor: Nota | null = null;
    for (const n of this.terreno?.notas ?? []) {
      const [a, b, p] = this.enPantalla(n.pos.x, n.pos.y, n.pos.z);
      const d = Math.hypot(a - x, b - y);
      if (p <= 1 && d < radio && !this.tapada(n)) [radio, mejor] = [d, n];
    }
    return mejor;
  }
  /** Otra estructura (o la propia cúpula) queda entre la cámara y la nota. */
  private tapada(n: Nota): boolean {
    const c = this.cam.position;
    for (let i = 1; i < 32; i++) {
      const k = (i / 32) ** 1.5;
      const y = n.pos.y + (c.y - n.pos.y) * k;
      if (y < this.terreno!.suelo(n.pos.x + (c.x - n.pos.x) * k, n.pos.z + (c.z - n.pos.z) * k) - 0.35) return true;
    }
    return false;
  }

  private etiqueta(clase: string, color: Color, ...hijos: (string | Node)[]): Etiqueta {
    const el = document.createElement('div');
    el.className = clase;
    el.style.setProperty('--c', `#${color.getHexString()}`);
    el.append(...hijos);
    this.rotulos.append(el);
    return { el, w: 0, h: 0, ver: false };
  }
  private quitarNota(path: string): void {
    this.deNota.get(path)?.el.remove();
    this.deNota.delete(path);
  }
  private rehacerEtiquetas(): void {
    for (const e of this.deZona) e.el.remove();
    for (const path of [...this.deNota.keys()]) this.quitarNota(path);
    this.deZona = this.terreno!.zonas.map((zona) => {
      const nombre = document.createElement('b');
      nombre.textContent = zona.nombre;
      return Object.assign(this.etiqueta('arana-zona', zona.color, nombre, document.createElement('span')), { zona });
    });
    this.zonaActiva = 0;
    this.proximaEtiqueta = 0;
  }
  private paraNota(nota: Nota): Etiqueta {
    let e = this.deNota.get(nota.path);
    if (!e) {
      e = Object.assign(this.etiqueta('arana-nota', this.terreno!.zonas[nota.zona]!.color, nota.titulo), { nota });
      this.deNota.set(nota.path, e);
    }
    return e;
  }
  private sitio(e: Etiqueta): [number, number, number] {
    if (e.zona) {
      const [x, y, p] = this.enPantalla(e.zona.x, e.zona.y + e.zona.alto + 0.9, e.zona.z);
      return [x - e.w / 2, y - 40, p];
    }
    const { x: a, y: b, z: c } = e.nota!.pos;
    const [x, y, p] = this.enPantalla(a, b, c);
    return [x + 12, y - 26, p];
  }

  private rotular(ahora: number, m: Marcha, nubes: Nebulosas): void {
    if (this.op.reducido || ahora > this.proximaEtiqueta) {
      this.proximaEtiqueta = ahora + 250;
      this.repartir(m, nubes);
    }
    for (const e of [...this.deZona, ...this.deNota.values()]) {
      if (!e.ver) continue;
      const [x, y] = this.sitio(e);
      e.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    }
    const n = this.raton && !this.arrastre ? this.notaEn(...this.raton) : null;
    this.lienzo.style.cursor = n ? 'pointer' : '';
    this.globo.hidden = !n;
    if (n && this.raton) {
      this.globo.textContent = `${this.terreno!.zonas[n.zona]!.nombre} / ${n.titulo} · ${n.palabras} palabras`;
      const x = Math.max(4, Math.min(this.raton[0] + 14, this.W - this.globo.offsetWidth - 4));
      this.globo.style.transform = `translate(${x}px,${Math.min(this.raton[1] + 18, this.H - 28)}px)`;
    }
  }

  /** Qué etiquetas caben sin pisarse: primero la nota y la estructura actuales, luego lo visitado y al final el resto. */
  private repartir(m: Marcha, nubes: Nebulosas): void {
    const { zonas } = this.terreno!;
    let mas = 0;
    nubes.luz.forEach((l, i) => {
      if (l > nubes.luz[mas]! + 0.02) mas = i;
    });
    this.zonaActiva = m.leyendo ? m.nota.zona : mas;
    // el texto va antes de medir: su ancho decide qué cabe
    for (const e of this.deZona) {
      const zona = e.zona!;
      const l = zona.notas.filter((n) => this.leidas.has(n.path)).length;
      const aqui = zona.i === this.zonaActiva;
      const estado = aqui && m.camina ? 'pasando' : aqui && m.reposar ? 'última lectura' : aqui ? { read: 'leyendo', write: 'editando', search: 'buscando' }[this.cuerpo.tono] : '';
      const texto = `${l ? `${l}/${zona.notas.length} leídas` : `${zona.notas.length} notas`}${estado ? ` · ${estado}` : ''}`;
      e.el.classList.toggle('viva', nubes.luz[zona.i]! > 0.12);
      if (e.el.lastElementChild!.textContent === texto) continue;
      e.el.lastElementChild!.textContent = texto;
      e.w = e.h = 0;
    }
    const enFoco = (z: Zona) => this.foco === null || z.key === this.foco || z.key.startsWith(`${this.foco}/`);
    const notas = (z: Zona, n: number) =>
      [...z.notas].sort((a, b) => Number(b === m.nota) - Number(a === m.nota) || Number(this.leidas.has(b.path)) - Number(this.leidas.has(a.path)) || b.grado - a.grado).slice(0, n);

    const fija = this.paraNota(m.nota);
    const cola: Etiqueta[] = [fija, this.deZona[this.zonaActiva]!];
    if (this.dist < 34) cola.push(...notas(zonas[this.zonaActiva]!, 4).map((n) => this.paraNota(n)));
    cola.push(...[...this.deZona].filter((e) => enFoco(e.zona!)).sort((a, b) => Number(nubes.visitada[b.zona!.i]) - Number(nubes.visitada[a.zona!.i])));
    if (this.dist < 30) for (const z of zonas) if (nubes.visitada[z.i] && z.i !== this.zonaActiva) cola.push(...notas(z, 2).filter((n) => this.leidas.has(n.path)).map((n) => this.paraNota(n)));

    const [ax, ay] = this.enPantalla(m.pos.x, m.pos.y, m.pos.z);
    const rad = (this.H * 2.7) / this.dist;
    const ocupado: Caja[] = [[ax - rad, ay - rad * 0.8, rad * 2, rad * 1.6], ...this.estorbos()];
    const choca = (b: Caja) => ocupado.some((o) => b[0] < o[0] + o[2] + 6 && b[0] + b[2] + 6 > o[0] && b[1] < o[1] + o[3] + 4 && b[1] + b[3] + 4 > o[1]);
    const caben = new Set<Etiqueta>();
    for (const e of cola) {
      if (caben.has(e)) continue;
      e.w ||= e.el.offsetWidth;
      e.h ||= e.el.offsetHeight;
      const [x, y, p] = this.sitio(e);
      const b: Caja = [x, y, e.w, e.h];
      if (p > 1 || x < 6 || y < 6 || x + e.w > this.W - 6 || y + e.h > this.H - 6 || (e !== fija && choca(b))) continue;
      caben.add(e);
      ocupado.push(b);
    }
    for (const e of [...this.deZona, ...this.deNota.values()]) {
      e.ver = caben.has(e);
      e.el.classList.toggle('ver', e.ver);
      if (e.nota) e.el.classList.toggle('foco', e.nota === m.nota && !m.reposar);
    }
  }

  /** Lo que la página pone encima de la pantalla (cabecera, botones, cambios recientes). */
  private estorbos(): Caja[] {
    const base = this.caja.getBoundingClientRect();
    return [...(this.caja.parentElement?.children ?? [])]
      .filter((e) => e !== this.caja)
      .map((e) => e.getBoundingClientRect())
      .map((r) => [r.left - base.left, r.top - base.top, r.width, r.height]);
  }
}
