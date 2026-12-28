// Guardado agrupado y en orden (sin React). Los cambios seguidos de una misma red se juntan en un solo
// envío tras una pequeña espera, y dos envíos de la misma red nunca van a la vez: el segundo espera a que
// termine el primero, para que el servidor no se quede con el viejo. Se prueba en
// tests/terminales-guardado-red.test.ts.

export class GuardadoAgrupado {
  private readonly relojes = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly cadenas = new Map<string, Promise<void>>();
  private readonly enCamino = new Map<string, number>();

  constructor(
    /** Manda al servidor el estado actual de `id`. */
    private readonly enviar: (id: string) => Promise<void>,
    private readonly esperaMs: number,
    private readonly alFallar: (id: string, e: Error) => void,
  ) {}

  /** Hay un cambio nuevo en `id`: se enviará cuando pasen `esperaMs` sin más cambios. */
  programar(id: string): void {
    clearTimeout(this.relojes.get(id));
    this.relojes.set(
      id,
      setTimeout(() => {
        this.relojes.delete(id);
        this.encolar(id);
      }, this.esperaMs),
    );
  }

  private encolar(id: string): Promise<void> {
    this.enCamino.set(id, (this.enCamino.get(id) ?? 0) + 1);
    const siguiente = (this.cadenas.get(id) ?? Promise.resolve())
      .then(() => this.enviar(id))
      .catch((e: unknown) => this.alFallar(id, e instanceof Error ? e : new Error(String(e))))
      .finally(() => {
        const quedan = (this.enCamino.get(id) ?? 1) - 1;
        if (quedan > 0) this.enCamino.set(id, quedan);
        else {
          this.enCamino.delete(id);
          if (this.cadenas.get(id) === siguiente) this.cadenas.delete(id);
        }
      });
    this.cadenas.set(id, siguiente);
    return siguiente;
  }

  /** Tiene cambios sin mandar o un envío que aún no ha vuelto: lo que diga el servidor de ella está atrasado. */
  pendiente(id: string): boolean {
    return this.relojes.has(id) || this.enCamino.has(id);
  }

  /** Redes con cambios que todavía no se han mandado. */
  idsEsperando(): string[] {
    return [...this.relojes.keys()];
  }

  /** Manda ya lo que esperaba y se resuelve cuando todo lo de `id` ha llegado. */
  vaciar(id: string): Promise<void> {
    if (this.relojes.has(id)) {
      clearTimeout(this.relojes.get(id));
      this.relojes.delete(id);
      return this.encolar(id);
    }
    return this.cadenas.get(id) ?? Promise.resolve();
  }

  /** Cancela lo que esperaba (devuelve si había algo) y espera al envío que ya estuviera de camino. */
  async descartar(id: string): Promise<boolean> {
    const habia = this.relojes.has(id);
    clearTimeout(this.relojes.get(id));
    this.relojes.delete(id);
    await this.cadenas.get(id);
    return habia;
  }

  /** Cancela todas las esperas sin enviar nada (al desmontar, después de mandar lo pendiente por otra vía). */
  parar(): void {
    for (const reloj of this.relojes.values()) clearTimeout(reloj);
    this.relojes.clear();
  }
}
