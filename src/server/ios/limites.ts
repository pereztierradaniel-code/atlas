// Límites de peticiones del iPhone, en memoria (se reinician con el servidor; basta para un
// solo dispositivo). El reloj se inyecta para poder probarlos.

export type Reloj = () => number;

/** Ventana deslizante: como mucho `max` sucesos en `ventanaMs` por clave. */
export class Ventana {
  private sucesos = new Map<string, number[]>();
  constructor(
    private max: number,
    private ventanaMs: number,
    private reloj: Reloj,
  ) {}
  /** Cuenta un suceso si cabe; devuelve false si se pasa del límite (y entonces no lo cuenta). */
  intentar(clave = '*'): boolean {
    const ahora = this.reloj();
    const lista = (this.sucesos.get(clave) ?? []).filter((t) => ahora - t < this.ventanaMs);
    if (lista.length >= this.max) {
      this.sucesos.set(clave, lista);
      return false;
    }
    lista.push(ahora);
    this.sucesos.set(clave, lista);
    return true;
  }
  /** Sucesos dentro de la ventana, sin contar uno nuevo. */
  cuenta(clave = '*'): number {
    const ahora = this.reloj();
    return (this.sucesos.get(clave) ?? []).filter((t) => ahora - t < this.ventanaMs).length;
  }
}

export interface LimitesIos {
  global: Ventana;
  fallos: Ventana;
  bloqueadoHasta: number;
  fotoCorta: Ventana;
  fotoDia: Ventana;
  saldo: Ventana;
  reloj: Reloj;
}

export function crearLimites(reloj: Reloj = Date.now): LimitesIos {
  return {
    global: new Ventana(120, 60_000, reloj),
    fallos: new Ventana(10, 10 * 60_000, reloj),
    bloqueadoHasta: 0,
    fotoCorta: new Ventana(6, 10 * 60_000, reloj),
    fotoDia: new Ventana(30, 24 * 3600_000, reloj),
    saldo: new Ventana(10, 60_000, reloj),
    reloj,
  };
}

/** Bloqueo tras 10 códigos erróneos en 10 minutos: 15 minutos sin aceptar nada. */
export const BLOQUEO_MS = 15 * 60_000;
