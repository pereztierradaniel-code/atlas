// Búfer circular de la salida de una terminal (decisión 25): solo en memoria, nunca en la base de datos
// ni en los registros. Cada trozo lleva un número de secuencia para que el cliente reconecte sin perder nada.

export interface Trozo {
  seq: number;
  datos: string;
}

export interface Lectura {
  trozos: Trozo[];
  /** true si el cliente pidió trozos que ya se descartaron: tiene que limpiar la pantalla y empezar de nuevo. */
  recortado: boolean;
  ultimoSeq: number;
}

const contarLineas = (s: string): number => {
  let n = 0;
  for (let i = s.indexOf('\n'); i !== -1; i = s.indexOf('\n', i + 1)) n++;
  return n;
};

export class BufferCircular {
  private trozos: (Trozo & { lineas: number })[] = [];
  private lineas = 0;
  private bytes = 0;
  private seq = 0;

  constructor(
    private readonly maxLineas = 5000,
    /** Tope de caracteres por si una CLI pinta mucho sin saltos de línea. */
    private readonly maxCaracteres = 4_000_000,
  ) {}

  get ultimoSeq(): number {
    return this.seq;
  }

  añadir(datos: string): number {
    if (!datos) return this.seq;
    const lineas = contarLineas(datos);
    this.seq++;
    this.trozos.push({ seq: this.seq, datos, lineas });
    this.lineas += lineas;
    this.bytes += datos.length;
    while (this.trozos.length > 1 && (this.lineas > this.maxLineas || this.bytes > this.maxCaracteres)) {
      const fuera = this.trozos.shift()!;
      this.lineas -= fuera.lineas;
      this.bytes -= fuera.datos.length;
    }
    return this.seq;
  }

  /** Trozos posteriores a `desde` (0 = todo lo que queda). */
  desde(desde = 0): Lectura {
    const primero = this.trozos[0]?.seq ?? this.seq + 1;
    const recortado = desde > 0 && desde + 1 < primero;
    const trozos = this.trozos.filter((t) => t.seq > desde).map(({ seq, datos }) => ({ seq, datos }));
    return { trozos, recortado, ultimoSeq: this.seq };
  }

  vaciar(): void {
    this.trozos = [];
    this.lineas = 0;
    this.bytes = 0;
  }
}
