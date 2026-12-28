// Voz de Atlas en local: Whisper (voz a texto) y Piper (texto a voz). Nada sale del PC.
// Los programas y modelos viven en data/voice (fuera de git); `npm run voice:setup` los coloca.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { cleanTranscript, speakableText, type AtlasVoiceStatus } from '../../shared/voice';

export interface VoicePaths {
  whisperExe: string;
  /** Version para la tarjeta NVIDIA (opcional; si falla se usa la de procesador). */
  whisperGpuExe: string;
  whisperModel: string;
  piperExe: string;
  piperVoice: string;
  wakeModel: string;
}

export function voicePaths(root = resolve(process.env.ATLAS_VOICE_DIR ?? 'data/voice')): VoicePaths {
  return {
    whisperExe: join(root, 'whisper', 'whisper-cli.exe'),
    whisperGpuExe: join(root, 'whisper-gpu', 'whisper-cli.exe'),
    whisperModel: join(root, 'models', 'ggml-small.bin'),
    piperExe: join(root, 'piper', 'piper.exe'),
    piperVoice: join(root, 'voices', 'es_ES-davefx-medium.onnx'),
    wakeModel: join(root, 'wake', 'vosk-model-small-es.tar.gz'),
  };
}

/** Lo que necesita la API de voz (se sustituye en las pruebas). */
export interface VoiceBackend {
  status(): AtlasVoiceStatus;
  transcribe(wav: Uint8Array): Promise<string>;
  speak(text: string): Promise<Uint8Array>;
  /** Ruta del modelo de la palabra «Atlas», o null si no esta. */
  wakeModelPath(): string | null;
  shutdown?(): void;
}

export class VoiceBusyError extends Error {
  constructor() {
    super('Atlas ya está procesando voz; espera un momento');
  }
}

/** Tiempo para transcribir: un minuto para frases y más para notas largas (en procesador van a ~1/3 de lo que duran). */
export const esperaWhisper = (segundos: number) => Math.max(60_000, Math.round(30_000 + segundos * 1500));

/** Segundos de audio de un WAV mono de 16 bits a 16 kHz. */
export const wavSeconds = (bytes: number) => Math.max(0, bytes - 44) / 32_000;

/**
 * Contexto de audio para Whisper en procesador: solo lo que dura la frase (+ margen) en vez de
 * los 30 s fijos. Asi el paso mas lento tarda ~3 veces menos en frases cortas.
 */
export function audioCtxFor(seconds: number): number {
  return Math.min(1500, Math.max(256, Math.ceil(seconds * 50) + 128));
}

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function run(exe: string, args: string[], timeoutMs: number, cwd = dirname(exe)): Promise<RunResult> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const cap = (s: string, add: Buffer) => (s.length > 200_000 ? s : s + add.toString('utf8'));
    child.stdout.on('data', (d: Buffer) => (stdout = cap(stdout, d)));
    child.stderr.on('data', (d: Buffer) => (stderr = cap(stderr, d)));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolveRun({ code, stdout, stderr });
    });
  });
}

const PIPER_IDLE_MS = 10 * 60_000;
const MAX_TTS_QUEUE = 4;

/**
 * Piper siempre cargado: un solo proceso recibe una frase por linea y contesta con la ruta del
 * WAV generado. Ahorra ~2 s por frase frente a arrancarlo cada vez. Se cierra tras 10 min sin uso.
 */
class PiperWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private dir: string | null = null;
  private waiting: { resolve: (path: string) => void; reject: (e: Error) => void } | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private buf = '';

  constructor(private readonly exe: string, private readonly voice: string) {}

  private async ensure(): Promise<ChildProcessWithoutNullStreams> {
    if (this.child) return this.child;
    this.dir = await mkdtemp(join(tmpdir(), 'atlas-piper-'));
    const child = spawn(this.exe, ['--model', this.voice, '--output_dir', this.dir, '--length_scale', '0.95', '--sentence_silence', '0.25'], {
      cwd: dirname(this.exe),
      windowsHide: true,
    });
    child.stdout.on('data', (d: Buffer) => {
      this.buf += d.toString('utf8');
      let nl: number;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (line && this.waiting) {
          this.waiting.resolve(line);
          this.waiting = null;
        }
      }
    });
    child.stderr.resume();
    const gone = () => {
      if (this.child !== child) return;
      this.child = null;
      this.waiting?.reject(new Error('Piper se cerró'));
      this.waiting = null;
    };
    child.on('exit', gone);
    child.on('error', gone);
    // En Windows el hijo sobreviviria al servidor: se cierra con el.
    const onExit = () => child.kill();
    process.once('exit', onExit);
    child.once('exit', () => process.off('exit', onExit));
    this.child = child;
    return child;
  }

  speak(line: string): Promise<Uint8Array> {
    if (this.queued >= MAX_TTS_QUEUE) return Promise.reject(new VoiceBusyError());
    this.queued++;
    const job = this.chain.then(async () => {
      if (this.idle) clearTimeout(this.idle);
      const child = await this.ensure();
      const path = await new Promise<string>((res, rej) => {
        const timer = setTimeout(() => {
          this.waiting = null;
          child.kill();
          rej(new Error('Piper tardó demasiado'));
        }, 30_000);
        this.waiting = {
          resolve: (p) => (clearTimeout(timer), res(p)),
          reject: (e) => (clearTimeout(timer), rej(e)),
        };
        child.stdin.write(`${line.replace(/\s+/g, ' ')}\n`);
      });
      const wav = new Uint8Array(await readFile(path));
      await rm(path, { force: true }).catch(() => undefined);
      return wav;
    });
    const done = job.finally(() => {
      this.queued--;
      if (this.idle) clearTimeout(this.idle);
      this.idle = setTimeout(() => this.stop(), PIPER_IDLE_MS);
      this.idle.unref?.();
    });
    this.chain = done.catch(() => undefined);
    return done;
  }

  stop(): void {
    this.child?.kill();
    this.child = null;
    if (this.dir) void rm(this.dir, { recursive: true, force: true }).catch(() => undefined);
    this.dir = null;
  }
}

const GPU_RETRY_MS = 10 * 60_000;

export class LocalVoice implements VoiceBackend {
  private sttBusy = false;
  private gpuFailedAt = 0;
  private readonly threads = String(Math.max(2, Math.min(8, availableParallelism())));
  private readonly piper: PiperWorker;

  constructor(private readonly paths: VoicePaths = voicePaths()) {
    this.piper = new PiperWorker(paths.piperExe, paths.piperVoice);
  }

  status(): AtlasVoiceStatus {
    const p = this.paths;
    return {
      stt: (existsSync(p.whisperExe) || existsSync(p.whisperGpuExe)) && existsSync(p.whisperModel),
      tts: existsSync(p.piperExe) && existsSync(p.piperVoice),
      wake: existsSync(p.wakeModel),
    };
  }

  wakeModelPath(): string | null {
    return existsSync(this.paths.wakeModel) ? this.paths.wakeModel : null;
  }

  private async whisper(exe: string, file: string, seconds: number, gpu: boolean): Promise<string> {
    const args = ['-m', this.paths.whisperModel, '-f', file, '-l', 'es', '-t', this.threads, '-nt', '-np', '-bs', '2'];
    if (!gpu) args.push('-ac', String(audioCtxFor(seconds)));
    const r = await run(exe, args, esperaWhisper(seconds));
    if (r.code !== 0) throw new Error('Whisper no pudo entender el audio');
    // La version GPU sin tarjeta disponible funciona, pero lenta: las siguientes van por procesador.
    if (gpu && /no GPU found/i.test(r.stderr)) this.gpuFailedAt = Date.now();
    return cleanTranscript(r.stdout);
  }

  async transcribe(wav: Uint8Array): Promise<string> {
    if (!this.status().stt) throw new Error('Whisper no está instalado (npm run voice:setup)');
    if (this.sttBusy) throw new VoiceBusyError();
    this.sttBusy = true;
    const dir = await mkdtemp(join(tmpdir(), 'atlas-voz-'));
    try {
      const file = join(dir, 'voz.wav');
      await writeFile(file, wav);
      const seconds = wavSeconds(wav.length);
      const p = this.paths;
      // GPU por defecto si esta instalada (ATLAS_WHISPER_GPU=0 la apaga). GTX 1650: ~5-9 s por frase frente a ~9 s en CPU;
      // la primerisima vez tardo 130 s porque CUDA compila sus nucleos y los guarda en cache.
      const tryGpu = process.env.ATLAS_WHISPER_GPU !== '0' && existsSync(p.whisperGpuExe) && Date.now() - this.gpuFailedAt > GPU_RETRY_MS;
      if (tryGpu) {
        try {
          return await this.whisper(p.whisperGpuExe, file, seconds, true);
        } catch (e) {
          // Sin GPU (driver, juego ocupandola...): se usa el procesador y se reintenta en 10 min.
          this.gpuFailedAt = Date.now();
          if (!existsSync(p.whisperExe)) throw e;
        }
      }
      return await this.whisper(p.whisperExe, file, seconds, false);
    } finally {
      this.sttBusy = false;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Nota de voz en cualquier formato (Telegram manda OGG/Opus) → texto. ffmpeg la pasa a WAV; como mucho 5 minutos.
   * Si Whisper está con otra frase, espera su turno.
   */
  async transcribirNota(audio: Uint8Array): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'atlas-nota-'));
    let wav: Uint8Array;
    try {
      const entrada = join(dir, 'nota');
      const salida = join(dir, 'nota.wav');
      await writeFile(entrada, audio);
      const args = ['-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', entrada, '-t', '300', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-map_metadata', '-1', '-fflags', '+bitexact', salida];
      const r = await run(process.env.ATLAS_FFMPEG?.trim() || 'ffmpeg', args, 60_000, dir);
      if (r.code !== 0) throw new Error('ffmpeg no pudo leer el audio');
      wav = new Uint8Array(await readFile(salida));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    const limite = Date.now() + 3 * 60_000;
    for (;;) {
      try {
        return await this.transcribe(wav);
      } catch (e) {
        if (!(e instanceof VoiceBusyError) || Date.now() > limite) throw e;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  async speak(text: string): Promise<Uint8Array> {
    if (!this.status().tts) throw new Error('Piper no está instalado (npm run voice:setup)');
    const say = speakableText(text);
    if (!say) throw new Error('No hay nada que leer');
    return this.piper.speak(say);
  }

  shutdown(): void {
    this.piper.stop();
  }
}
