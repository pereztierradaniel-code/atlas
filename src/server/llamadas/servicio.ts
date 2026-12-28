// «Llámame»: Atlas escribe el motivo por Telegram y hace sonar el móvil de Dani. Solo a Dani y solo si lo pide.
// Lo pendiente vive en la base de datos: sobrevive a reinicios y cada llamada se marca antes de hacerse, así no se repite.

import { randomBytes } from 'node:crypto';
import { addDays, isDateStr, toDateStr, toTimeStr, zonedToUtc } from '@shared/time';
import type { OfficeTask, OfficeTaskStatus } from '@shared/oficina';
import type { AppContext } from '../context';
import { recortar } from '../telegram/voz';
import type { Timbre } from './callmebot';

export interface PeticionLlamada {
  motivo?: string;
  /** 'HH:MM' en la hora de Dani. */
  hora?: string;
  /** 'hoy', 'mañana' o 'AAAA-MM-DD'. Sin él, la próxima vez que sea esa hora. */
  dia?: string;
  minutos?: number;
  /** Id de una tarea de la Oficina, o cualquier otro texto para «la que está en marcha». */
  al_terminar?: string;
}

/** Lo que Atlas necesita para sus herramientas. */
export interface LlamadasLink {
  programar(p: PeticionLlamada): string;
  ver(): string;
  cancelar(id: string): string;
}

export const DESCRIPCIONES_LLAMADAS = {
  llamar:
    'Programa una llamada a Dani: a su hora le suena el móvil y el motivo le llega escrito por Telegram. Úsala solo cuando Dani pida que le llames o le despiertes. Rellena hora (y dia si lo dijo), o minutos, o al_terminar. Después repítele el momento exacto que devuelve la herramienta. No sirve para llamar a otras personas o negocios: eso no puedes hacerlo.',
  motivo: 'Para qué es, en pocas palabras',
  hora: 'HH:MM en 24 horas. Si Dani dice «a las 7» sin más, elige lo más lógico (p. ej. «despiértame» = 07:00)',
  dia: 'hoy, mañana o AAAA-MM-DD; vacío = la próxima vez que sea esa hora',
  minutos: 'Dentro de cuántos minutos',
  alTerminar: 'Para «cuando acabe la tarea» de la Oficina: su id o, si no lo sabes, «tarea»',
  ver: 'Llamadas a Dani pendientes, con su id.',
  cancelar: 'Cancela una llamada a Dani pendiente por su id, o «todas».',
};

export interface OpcionesLlamadas {
  /** Mensaje por el bot de Atlas, a cualquier hora. Falla si no sale. */
  escribir: (texto: string) => Promise<void>;
  /** null = sin timbre configurado: solo se escribe. */
  sonar: Timbre | null;
  tareas?: { tarea(id: string): OfficeTask | null; tareas(f: { estados?: OfficeTaskStatus[]; limite?: number }): OfficeTask[] } | null;
  log?: (texto: string) => void;
}

interface Fila {
  id: string;
  motivo: string;
  cuando: string | null;
  tarea_id: string | null;
}

const MAX_DIA = 10;
const MAX_PENDIENTES = 20;
const TARDE_MS = 15 * 60_000;
const MAX_ADELANTO_MS = 30 * 24 * 60 * 60_000;
const REVISAR_MS = 20_000;
const EN_MARCHA: OfficeTaskStatus[] = ['pendiente', 'ejecutando', 'esperando'];

export class Llamadas implements LlamadasLink {
  private reloj: ReturnType<typeof setInterval> | null = null;
  private revisando = false;

  constructor(
    private readonly ctx: AppContext,
    private readonly o: OpcionesLlamadas,
  ) {
    ctx.db.exec(`CREATE TABLE IF NOT EXISTS llamadas (
      id TEXT PRIMARY KEY,
      motivo TEXT NOT NULL,
      cuando TEXT,
      tarea_id TEXT,
      estado TEXT NOT NULL CHECK (estado IN ('pendiente','sonada','escrita','cancelada')),
      creada TEXT NOT NULL,
      hecha TEXT
    )`);
  }

  start(): void {
    if (this.reloj) return;
    void this.revisar();
    this.reloj = setInterval(() => void this.revisar(), REVISAR_MS);
    this.reloj.unref?.();
  }

  stop(): void {
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
  }

  // --- Lo que usa Atlas ---

  programar(p: PeticionLlamada): string {
    const motivo = recortar(p.motivo ?? '', 200);
    if (this.pendientes().length >= MAX_PENDIENTES) return `No la he programado: ya hay ${MAX_PENDIENTES} llamadas pendientes.`;
    const extra = this.o.sonar ? '' : ' El timbre no está configurado, así que le llegará solo por escrito.';
    if (p.al_terminar?.trim()) {
      const t = this.buscarTarea(p.al_terminar.trim());
      if (typeof t === 'string') return t;
      const titulo = recortar(t.instruccion, 80);
      this.guardar(motivo || titulo, null, t.id);
      return `Programada: llamaré a Dani cuando acabe «${titulo}».${extra}`;
    }
    if (!motivo) return 'No la he programado: falta para qué es la llamada.';
    const cuando = this.momento(p);
    if (typeof cuando === 'string') return `No la he programado: ${cuando}`;
    this.guardar(motivo, cuando, null);
    return `Programada: ${this.texto(cuando)}, para «${motivo}».${extra}`;
  }

  ver(): string {
    const filas = this.pendientes();
    if (!filas.length) return 'No hay llamadas pendientes.';
    return filas.map((f) => `[${f.id}] ${f.cuando ? this.texto(new Date(f.cuando)) : 'cuando acabe la tarea'}: ${f.motivo}`).join('\n');
  }

  cancelar(id: string): string {
    const todas = /^todas$/i.test(id.trim());
    const r = this.ctx.db.prepare(`UPDATE llamadas SET estado = 'cancelada', hecha = ? WHERE estado = 'pendiente' AND (? = 1 OR id = ?)`).run(this.ahora(), todas ? 1 : 0, id.trim());
    return r.changes ? `Canceladas: ${r.changes}.` : 'No encuentro esa llamada pendiente.';
  }

  // --- Reloj ---

  /** Hace las llamadas que tocan. Público para las pruebas. */
  async revisar(): Promise<void> {
    if (this.revisando) return;
    this.revisando = true;
    try {
      for (const f of this.pendientes()) {
        try {
          await this.atender(f);
        } catch (err) {
          // Sigue pendiente: se reintenta en la próxima vuelta.
          this.registrar(`No salió la llamada ${f.id}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      this.registrar(`No se pudieron revisar: ${(err as Error).message}`);
    } finally {
      this.revisando = false;
    }
  }

  private async atender(f: Fila): Promise<void> {
    const now = this.ctx.now().getTime();
    let motivo = f.motivo;
    let tarde = false;
    if (f.tarea_id) {
      const t = this.o.tareas?.tarea(f.tarea_id);
      if (t && EN_MARCHA.includes(t.estado)) return;
      motivo = t ? `la tarea «${motivo}» está ${t.estado}` : `la tarea «${motivo}» ya no existe`;
    } else {
      const cuando = Date.parse(f.cuando!);
      if (cuando > now) return;
      tarde = now - cuando > TARDE_MS;
    }
    const suena = this.o.sonar !== null && !tarde && this.sonadasHoy() < MAX_DIA;
    // Se marca antes de avisar: si el servidor se cierra a medias, no vuelve a sonar.
    if (!this.marcar(f.id, 'pendiente', suena ? 'sonada' : 'escrita')) return;
    try {
      await this.o.escribir(tarde ? `📞 Jefe, tenía que llamarte (${this.texto(new Date(f.cuando!))}) y el PC no estaba despierto: ${motivo}` : `📞 Jefe, te llamo: ${motivo}\nContéstame por aquí, con texto o nota de voz.`);
    } catch (err) {
      this.marcar(f.id, suena ? 'sonada' : 'escrita', 'pendiente');
      throw err;
    }
    // El motivo ya ha llegado: si el timbre falla, no se repite nada.
    if (suena) await this.o.sonar!().catch((err) => this.registrar(`No sonó la llamada ${f.id}: ${(err as Error).message}`));
  }

  // --- Datos ---

  private ahora = () => this.ctx.now().toISOString();
  private registrar = (t: string) => (this.o.log ?? console.error)(`[llamadas] ${t}`);

  private pendientes(): Fila[] {
    return this.ctx.db.prepare(`SELECT id, motivo, cuando, tarea_id FROM llamadas WHERE estado = 'pendiente' ORDER BY cuando IS NULL, cuando`).all() as unknown as Fila[];
  }

  private guardar(motivo: string, cuando: Date | null, tarea: string | null): void {
    this.ctx.db
      .prepare(`INSERT INTO llamadas (id, motivo, cuando, tarea_id, estado, creada) VALUES (?, ?, ?, ?, 'pendiente', ?)`)
      .run(randomBytes(3).toString('hex'), motivo, cuando?.toISOString() ?? null, tarea, this.ahora());
  }

  private marcar(id: string, de: string, a: string): boolean {
    return this.ctx.db.prepare('UPDATE llamadas SET estado = ?, hecha = ? WHERE id = ? AND estado = ?').run(a, a === 'pendiente' ? null : this.ahora(), id, de).changes === 1;
  }

  private sonadasHoy(): number {
    const tz = this.ctx.timeZone();
    const desde = zonedToUtc(toDateStr(this.ctx.now(), tz), '00:00', tz).toISOString();
    return (this.ctx.db.prepare(`SELECT COUNT(*) AS n FROM llamadas WHERE estado = 'sonada' AND hecha >= ?`).get(desde) as { n: number }).n;
  }

  /** Tarea de la Oficina por id; con cualquier otro texto, la única que esté en marcha. Texto = respuesta para Atlas. */
  private buscarTarea(ref: string): OfficeTask | string {
    const exacta = this.o.tareas?.tarea(ref);
    if (exacta) return EN_MARCHA.includes(exacta.estado) ? exacta : `No la he programado: esa tarea ya está ${exacta.estado}.`;
    const vivas = this.o.tareas?.tareas({ estados: EN_MARCHA, limite: 10 }) ?? [];
    if (!vivas.length) return 'No la he programado: no hay ninguna tarea de la Oficina en marcha.';
    if (vivas.length === 1) return vivas[0]!;
    return `No la he programado: hay varias tareas en marcha; pregunta a Dani cuál y usa su id.\n${vivas.map((t) => `${t.id}: ${recortar(t.instruccion, 80)}`).join('\n')}`;
  }

  /** El instante pedido, o por qué no vale. */
  private momento(p: PeticionLlamada): Date | string {
    const now = this.ctx.now();
    const tz = this.ctx.timeZone();
    if (p.minutos !== undefined) {
      if (!Number.isFinite(p.minutos) || p.minutos < 1 || p.minutos > 30 * 24 * 60) return 'los minutos tienen que ser entre 1 y 30 días.';
      return new Date(now.getTime() + Math.round(p.minutos) * 60_000);
    }
    const hora = p.hora?.trim();
    if (!hora) return 'falta cuándo (hora, minutos o al terminar una tarea).';
    const m = /^(\d{1,2}):(\d{2})$/.exec(hora);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return 'la hora tiene que ser HH:MM (24 horas).';
    const hhmm = `${m[1]!.padStart(2, '0')}:${m[2]}`;
    const hoy = toDateStr(now, tz);
    const pedido = p.dia?.trim().toLowerCase();
    const dia = !pedido || pedido === 'hoy' ? hoy : pedido === 'mañana' || pedido === 'manana' ? addDays(hoy, 1) : pedido;
    if (!isDateStr(dia) || Number.isNaN(Date.parse(dia)) || new Date(dia).toISOString().slice(0, 10) !== dia) return 'el día tiene que ser hoy, mañana o AAAA-MM-DD.';
    let cuando = zonedToUtc(dia, hhmm, tz);
    if (cuando <= now) {
      if (pedido) return `ese momento ya ha pasado (ahora son las ${toTimeStr(now, tz)}).`;
      cuando = zonedToUtc(addDays(hoy, 1), hhmm, tz);
    }
    if (cuando.getTime() - now.getTime() > MAX_ADELANTO_MS) return 'como mucho con 30 días de antelación.';
    return cuando;
  }

  private texto(d: Date): string {
    const tz = this.ctx.timeZone();
    const dia = toDateStr(d, tz);
    const hoy = toDateStr(this.ctx.now(), tz);
    const cual = dia === hoy ? 'hoy' : dia === addDays(hoy, 1) ? 'mañana' : `el ${dia.split('-').reverse().join('-')}`;
    return `${cual} a las ${toTimeStr(d, tz)}`;
  }
}
