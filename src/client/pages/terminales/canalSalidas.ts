// Un solo SSE para la salida de todas las terminales del panel (GET /api/terminales/salidas). Chromium abre
// como mucho 6 conexiones por servidor y en Electron las comparten Atlas, la oficina y las terminales: con un
// SSE por terminal, las teclas (POST) se quedaban esperando. El canal recuerda el último seq de cada terminal,
// descarta repetidos al reconectar y, si la conexión se cae del todo, vuelve a abrirla con espera creciente.

export interface OyenteSalida {
  salida: (datos: string) => void;
  reinicio: () => void;
  /** Al conectar: si el proceso sigue vivo. */
  listo: (viva: boolean) => void;
  fin: () => void;
  reanudada: () => void;
}

const ESPERA_MIN_MS = 1000;
const ESPERA_MAX_MS = 15_000;
/** El servidor manda un latido cada 15 s: sin noticias en 45 s la conexión se da por colgada y se reabre. */
const LATIDO_MAX_MS = 45_000;

export class CanalSalidas {
  private oyentes = new Map<string, OyenteSalida>();
  private ultimo = new Map<string, number>();
  private ids: string[] = [];
  private es: EventSource | null = null;
  private reloj: ReturnType<typeof setTimeout> | null = null;
  private espera = ESPERA_MIN_MS;
  private avisado = false;
  private vigia: ReturnType<typeof setInterval> | null = null;
  private ultimaNoticia = 0;

  constructor(private readonly onError: (msg: string) => void = () => undefined) {}

  suscribir(id: string, o: OyenteSalida): () => void {
    this.oyentes.set(id, o);
    return () => {
      if (this.oyentes.get(id) === o) this.oyentes.delete(id);
    };
  }

  /** Terminales que se quieren seguir; si cambian, se reconecta pidiendo a cada una desde lo que ya tiene. */
  poner(ids: readonly string[]): void {
    const nuevos = [...new Set(ids)].sort();
    if (this.es && nuevos.join(',') === this.ids.join(',')) return;
    for (const id of this.ultimo.keys()) if (!nuevos.includes(id)) this.ultimo.delete(id);
    this.ids = nuevos;
    this.espera = ESPERA_MIN_MS;
    this.conectar();
  }

  cerrar(): void {
    this.ids = [];
    this.desconectar();
  }

  /** Dirección del SSE con lo que ya tiene cada terminal (exportada para las pruebas). */
  url(): string {
    return `/api/terminales/salidas?${this.ids.map((id) => `s=${encodeURIComponent(id)}:${this.ultimo.get(id) ?? 0}`).join('&')}`;
  }

  /** Aplica un evento del servidor (exportado para las pruebas). */
  recibir(tipo: string, raw: string): void {
    let d: { s?: unknown; seq?: unknown; d?: unknown; viva?: unknown };
    try {
      d = JSON.parse(raw) as typeof d;
    } catch {
      return;
    }
    if (typeof d.s !== 'string') return;
    const o = this.oyentes.get(d.s);
    if (tipo === 'salida') {
      if (!o || typeof d.seq !== 'number' || typeof d.d !== 'string') return;
      if (d.seq <= (this.ultimo.get(d.s) ?? 0)) return; // repetido tras reconectar
      this.ultimo.set(d.s, d.seq);
      o.salida(d.d);
    } else if (tipo === 'reinicio') {
      this.ultimo.set(d.s, 0);
      o?.reinicio();
    } else if (tipo === 'listo') {
      this.espera = ESPERA_MIN_MS;
      this.avisado = false;
      o?.listo(d.viva === true);
    } else if (tipo === 'fin') o?.fin();
    else if (tipo === 'reanudada') o?.reanudada();
  }

  private desconectar(): void {
    if (this.reloj) clearTimeout(this.reloj);
    this.reloj = null;
    if (this.vigia) clearInterval(this.vigia);
    this.vigia = null;
    this.es?.close();
    this.es = null;
  }

  private conectar(): void {
    this.desconectar();
    if (this.ids.length === 0 || typeof EventSource === 'undefined') return;
    const es = new EventSource(this.url());
    this.es = es;
    this.ultimaNoticia = Date.now();
    for (const tipo of ['salida', 'reinicio', 'listo', 'fin', 'reanudada', 'cerrada']) {
      es.addEventListener(tipo, (e) => {
        this.ultimaNoticia = Date.now();
        this.recibir(tipo, (e as MessageEvent<string>).data);
      });
    }
    es.addEventListener('ping', () => {
      this.ultimaNoticia = Date.now();
    });
    // Si la conexión se queda colgada sin cerrarse (proxy, suspensión, servidor reiniciado), el navegador no
    // avisa: el vigía la reabre pidiendo desde el último seq de cada terminal.
    this.vigia = setInterval(() => {
      if (this.es === es && Date.now() - this.ultimaNoticia >= LATIDO_MAX_MS) this.conectar();
    }, 5000);
    // Se reconecta a mano (y no con el reintento del navegador) para pedir desde el último seq de cada una
    // y para seguir intentándolo aunque el servidor conteste con un error (reinicio, 429…).
    es.onerror = () => {
      if (this.es !== es) return;
      es.close();
      if (!this.avisado) this.onError('Se ha cortado la salida de las terminales: reconectando…');
      this.avisado = true;
      this.reloj = setTimeout(() => this.conectar(), this.espera);
      this.espera = Math.min(ESPERA_MAX_MS, this.espera * 2);
    };
  }
}
