// Movimiento de las personitas (fase 6, parte 4). Lógica pura, sin React ni reloj: se puede probar.
// El servidor solo dice en qué sala está cada uno; aquí se decide cómo llega andando hasta su sitio.

import type { OfficeWorker } from '@shared/oficina';
import { ENTRADA, longitud, puntoEn, ruta } from './caminos';
import type { Colocado, Pt, Sitio } from './plano';

type Pose = Sitio['pose'];

export interface Caminante {
  worker: OfficeWorker;
  /** Dónde está ahora mismo (casillas). */
  x: number;
  y: number;
  /** Postura actual: de pie mientras anda, la del sitio al llegar. */
  pose: Pose;
  destino: Pt;
  poseFinal: Pose;
  /** Camino que está recorriendo, o null si está en su sitio. */
  ruta: Pt[] | null;
  largo: number;
  /** Casillas ya recorridas del camino. */
  hecho: number;
  /** Milisegundos que espera antes de levantarse (para que no salgan todos a la vez). */
  espera: number;
  /** Llega de fuera del piso / se está yendo del piso. */
  entra: boolean;
  sale: boolean;
}

export type Movimiento = Map<string, Caminante>;

/** Casillas por segundo. */
export const VELOCIDAD = 3.2;
/** Separación entre uno y el siguiente al salir en grupo. */
export const ESCALON_MS = 260;
/** Tramo (en casillas) en el que quien entra o sale aparece o se desvanece. */
const FUNDIDO = 0.9;

/** Número fijo a partir del nombre: da variedad sin azar (misma persona, mismo ritmo). */
export function semilla(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973;
  return h;
}

/** Cada uno anda a su ritmo (entre un 90 % y un 110 % de la velocidad normal). */
export function velocidad(id: string): number {
  return VELOCIDAD * (0.9 + (semilla(id) % 21) / 100);
}

const mismo = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

function enSuSitio(c: Colocado): Caminante {
  return { worker: c.worker, x: c.x, y: c.y, pose: c.pose, destino: { x: c.x, y: c.y }, poseFinal: c.pose, ruta: null, largo: 0, hecho: 0, espera: 0, entra: false, sale: false };
}

/**
 * Ajusta el movimiento a la nueva colocación: quien cambia de sitio empieza a andar desde donde esté,
 * quien aparece entra por la entrada y quien desaparece se va por ella.
 * `inmediato` (o la primera vez, `previo` null) coloca a todos directamente, sin andar.
 */
export function actualizar(previo: Movimiento | null, colocados: Colocado[], inmediato = false): Movimiento {
  const next: Movimiento = new Map();
  let turno = 0;

  for (const c of colocados) {
    const id = c.worker.id;
    const destino = { x: c.x, y: c.y };
    const a = previo?.get(id);
    if (!previo || inmediato) {
      next.set(id, enSuSitio(c));
    } else if (!a) {
      const r = ruta(ENTRADA, destino);
      next.set(id, { worker: c.worker, x: ENTRADA.x, y: ENTRADA.y, pose: 'pie', destino, poseFinal: c.pose, ruta: r, largo: longitud(r), hecho: 0, espera: turno++ * ESCALON_MS, entra: true, sale: false });
    } else if (!a.sale && mismo(a.destino, destino)) {
      const igual = a.worker === c.worker && a.poseFinal === c.pose;
      next.set(id, igual ? a : { ...a, worker: c.worker, poseFinal: c.pose, pose: a.ruta ? a.pose : c.pose });
    } else {
      const r = ruta({ x: a.x, y: a.y }, destino);
      const yaAnda = a.ruta !== null && a.espera <= 0;
      next.set(id, { ...a, worker: c.worker, destino, poseFinal: c.pose, ruta: r, largo: longitud(r), hecho: 0, espera: yaAnda ? 0 : turno++ * ESCALON_MS, entra: false, sale: false });
    }
  }

  if (previo && !inmediato) {
    for (const [id, a] of previo) {
      if (next.has(id)) continue;
      if (a.sale) {
        next.set(id, a);
        continue;
      }
      const r = ruta({ x: a.x, y: a.y }, ENTRADA);
      const yaAnda = a.ruta !== null && a.espera <= 0;
      next.set(id, { ...a, destino: ENTRADA, poseFinal: 'pie', ruta: r, largo: longitud(r), hecho: 0, espera: yaAnda ? 0 : turno++ * ESCALON_MS, entra: false, sale: true });
    }
  }
  return next;
}

/** Avanza `dtMs` milisegundos. Devuelve el mismo mapa si nadie se mueve. */
export function avanzar(m: Movimiento, dtMs: number): Movimiento {
  if (!enMarcha(m)) return m;
  const next: Movimiento = new Map();
  for (const [id, a] of m) {
    if (!a.ruta) {
      next.set(id, a);
      continue;
    }
    if (a.espera > 0) {
      next.set(id, { ...a, espera: a.espera - dtMs });
      continue;
    }
    const hecho = a.hecho + (velocidad(id) * dtMs) / 1000;
    if (hecho >= a.largo) {
      if (a.sale) continue; // ha salido del piso
      next.set(id, { ...a, x: a.destino.x, y: a.destino.y, pose: a.poseFinal, ruta: null, largo: 0, hecho: 0, entra: false });
      continue;
    }
    const p = puntoEn(a.ruta, hecho);
    next.set(id, { ...a, x: p.x, y: p.y, pose: 'pie', hecho });
  }
  return next;
}

/** ¿Queda alguien andando o a punto de levantarse? */
export function enMarcha(m: Movimiento): boolean {
  for (const a of m.values()) if (a.ruta) return true;
  return false;
}

/** ¿Está dando pasos ahora mismo? */
export function andando(a: Caminante): boolean {
  return a.ruta !== null && a.espera <= 0;
}

/** Opacidad de 0 a 1: quien entra aparece poco a poco y quien sale se desvanece al llegar a la entrada. */
export function opacidad(a: Caminante): number {
  if (!a.ruta) return 1;
  if (a.entra) return Math.min(1, a.hecho / FUNDIDO);
  if (a.sale) return Math.max(0, Math.min(1, (a.largo - a.hecho) / FUNDIDO));
  return 1;
}
