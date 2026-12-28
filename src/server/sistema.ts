// Rendimiento del portátil para Atlas. Solo se mide cuando alguna pantalla lo pide, y todas comparten
// la misma lectura: medir no debe notarse en lo que se mide.

import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { cpus, freemem, totalmem } from 'node:os';
import type { SistemaEstado } from '@shared/sistema';

interface MuestraCpu {
  libre: number;
  total: number;
}

/** Lo que se lee del sistema (se sustituye en las pruebas). */
export interface PiezasSistema {
  ahora(): number;
  cpu(): MuestraCpu;
  memoria(): { libre: number; total: number };
  disco(): Promise<{ libre: number; total: number }>;
  ejecutar(exe: string, args: string[], timeoutMs: number): Promise<string>;
  esperar(ms: number): Promise<void>;
}

const CACHE_MS = 4000;
const LENTO_MS = 60_000;
/** Con batería, la gráfica se pregunta menos: consultarla la despierta. */
const GRAFICA_BATERIA_MS = 60_000;

// Batería y programa con más memoria (la misma cifra que el Administrador de tareas), en una sola pasada.
const SCRIPT_LENTO = [
  "$ErrorActionPreference='SilentlyContinue'",
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  '$b=Get-CimInstance Win32_Battery | Select-Object -First 1',
  "$g=Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property Name,WorkingSetPrivate | Where-Object { $_.Name -notin '_Total','Idle','Memory Compression' } | Group-Object { ($_.Name -split '#')[0] } | ForEach-Object { [pscustomobject]@{ n=$_.Name; m=($_.Group | Measure-Object WorkingSetPrivate -Sum).Sum } } | Sort-Object m -Descending | Select-Object -First 1",
  '[pscustomobject]@{ b=$(if($b){@{p=$b.EstimatedChargeRemaining;s=$b.BatteryStatus}}else{$null}); n=$g.n; m=$g.m } | ConvertTo-Json -Compress',
].join('; ');

const real: PiezasSistema = {
  ahora: () => Date.now(),
  cpu: () => {
    let libre = 0;
    let total = 0;
    for (const { times } of cpus()) {
      libre += times.idle;
      total += times.user + times.nice + times.sys + times.idle + times.irq;
    }
    return { libre, total };
  },
  memoria: () => ({ libre: freemem(), total: totalmem() }),
  disco: async () => {
    const s = await statfs(process.platform === 'win32' ? 'C:/' : '/');
    return { libre: s.bavail * s.bsize, total: s.blocks * s.bsize };
  },
  ejecutar: (exe, args, timeout) =>
    new Promise((ok, mal) => execFile(exe, args, { timeout, windowsHide: true, encoding: 'utf8' }, (err, stdout) => (err ? mal(err) : ok(stdout)))),
  esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export function usoCpu(a: MuestraCpu, b: MuestraCpu): number | null {
  const total = b.total - a.total;
  return total > 0 ? Math.min(100, Math.max(0, Math.round((1 - (b.libre - a.libre) / total) * 100))) : null;
}

/** Salida de nvidia-smi: «uso, temperatura». */
export function leerGrafica(salida: string): SistemaEstado['grafica'] {
  const [uso, temp] = (salida.split('\n')[0] ?? '').split(',').map((x) => (x.trim() ? Number(x) : NaN));
  return Number.isFinite(uso) && Number.isFinite(temp) ? { uso: Math.round(uso!), temp: Math.round(temp!) } : null;
}

export function leerLento(salida: string): Pick<SistemaEstado, 'bateria' | 'pesado'> {
  try {
    const d = JSON.parse(salida) as { b?: { p?: unknown; s?: unknown } | null; n?: unknown; m?: unknown };
    return {
      // BatteryStatus 1 = descargando; 4 y 5 = baja y crítica (también sin enchufar).
      bateria: typeof d.b?.p === 'number' ? { pct: Math.min(100, d.b.p), enchufado: ![1, 4, 5].includes(Number(d.b.s)) } : null,
      pesado: typeof d.n === 'string' && typeof d.m === 'number' ? { nombre: d.n.slice(0, 40), bytes: d.m } : null,
    };
  } catch {
    return { bateria: null, pesado: null };
  }
}

export class LectorSistema {
  private ultima: { at: number; estado: SistemaEstado } | null = null;
  private enCurso: Promise<SistemaEstado> | null = null;
  private muestra: MuestraCpu | null = null;
  private grafica: { at: number; dato: SistemaEstado['grafica'] } | null = null;
  private lento: Pick<SistemaEstado, 'bateria' | 'pesado'> = { bateria: null, pesado: null };
  private lentoAt = -Infinity;

  constructor(private readonly p: PiezasSistema = real) {}

  leer(): Promise<SistemaEstado> {
    if (this.enCurso) return this.enCurso;
    if (this.ultima && this.p.ahora() - this.ultima.at < CACHE_MS) return Promise.resolve(this.ultima.estado);
    this.enCurso = this.medir().finally(() => (this.enCurso = null));
    return this.enCurso;
  }

  private async medir(): Promise<SistemaEstado> {
    // No se espera: tarda un par de segundos y sus datos salen en la lectura siguiente.
    if (this.p.ahora() - this.lentoAt >= LENTO_MS) {
      this.lentoAt = this.p.ahora();
      void this.p.ejecutar('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT_LENTO], 20_000).then(
        (s) => (this.lento = leerLento(s)),
        () => (this.lento = { bateria: null, pesado: null }),
      );
    }
    if (!this.muestra) {
      this.muestra = this.p.cpu();
      await this.p.esperar(300);
    }
    const [grafica, disco] = await Promise.all([this.leerGrafica(), this.p.disco().catch(() => null)]);
    const antes = this.muestra;
    this.muestra = this.p.cpu();
    const m = this.p.memoria();
    const estado: SistemaEstado = { cpu: usoCpu(antes, this.muestra), memoria: { usada: m.total - m.libre, total: m.total }, grafica, disco, ...this.lento };
    this.ultima = { at: this.p.ahora(), estado };
    return estado;
  }

  private async leerGrafica(): Promise<SistemaEstado['grafica']> {
    const conBateria = this.lento.bateria?.enchufado === false;
    if (conBateria && this.grafica && this.p.ahora() - this.grafica.at < GRAFICA_BATERIA_MS) return this.grafica.dato;
    const dato = await this.p.ejecutar('nvidia-smi', ['--query-gpu=utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'], 3000).then(leerGrafica, () => null);
    this.grafica = { at: this.p.ahora(), dato };
    return dato;
  }
}
