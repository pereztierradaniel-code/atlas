// Uso: npm run voice:setup
// Coloca la voz local de Atlas a partir de las descargas de data/voice/dl:
//   whisper-bin-x64.zip, ggml-small.bin, piper_windows_amd64.zip,
//   es_ES-davefx-medium.onnx(.json) y vosk-model-small-es-0.42.zip
//   (opcional: whisper-bin-win-cuda-12.4.0-x64.zip para la GPU NVIDIA).
// Origen: GitHub ggml-org/whisper.cpp (b5454), rhasspy/piper (2023.11.14-2), Hugging Face
// ggerganov/whisper.cpp y rhasspy/piper-voices, alphacephei.com/vosk/models.
// No descarga nada: solo descomprime y ordena. Se puede repetir sin problema.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { voicePaths } from '../src/server/voice/voice';

const root = resolve(process.env.ATLAS_VOICE_DIR ?? 'data/voice');
const dl = join(root, 'dl');
const paths = voicePaths(root);

function tar(args: string[], cwd: string) {
  const r = spawnSync('tar', args, { cwd, stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) throw new Error(`tar ${args.join(' ')} falló`);
}

/** Busca un archivo por nombre dentro de una carpeta (recursivo). */
function find(dir: string, name: string): string | null {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p;
    if (e.isDirectory()) {
      const f = find(p, name);
      if (f) return f;
    }
  }
  return null;
}

const FORCE = process.argv.includes('--force');

function unzipInto(zip: string, dest: string, mustHave: string): void {
  // Ya instalado: no se toca (puede estar en uso por el servidor). --force lo reinstala.
  if (!FORCE && existsSync(join(dest, mustHave))) return;
  const tmp = `${dest}.tmp`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  tar(['-xf', zip], tmp);
  const exe = find(tmp, mustHave);
  if (!exe) throw new Error(`${zip} no contiene ${mustHave}`);
  rmSync(dest, { recursive: true, force: true });
  renameSync(dirname(exe), dest);
  rmSync(tmp, { recursive: true, force: true });
}

const need = (f: string) => {
  const p = join(dl, f);
  if (!existsSync(p)) throw new Error(`Falta ${p}`);
  return p;
};

/** Los modelos grandes se mueven (no se copian) para no ocupar el doble; si ya estan, se dejan. */
function place(f: string, dest: string): void {
  const src = join(dl, f);
  mkdirSync(dirname(dest), { recursive: true });
  if (existsSync(src)) {
    rmSync(dest, { force: true });
    renameSync(src, dest);
  } else if (!existsSync(dest)) {
    throw new Error(`Falta ${src}`);
  }
}

unzipInto(need('whisper-bin-x64.zip'), dirname(paths.whisperExe), 'whisper-cli.exe');
console.log('✓ Whisper');

// Opcional: version para tarjeta NVIDIA (mucho mas rapida). Si falla, Atlas usa la de procesador.
// (CUDA 12.4: el paquete 11.8 no trae cuBLAS y no llega a usar la tarjeta.)
const gpuZip = join(dl, 'whisper-bin-win-cuda-12.4.0-x64.zip');
if (existsSync(gpuZip)) {
  unzipInto(gpuZip, dirname(paths.whisperGpuExe), 'whisper-cli.exe');
  console.log('✓ Whisper para GPU NVIDIA');
}

place('ggml-small.bin', paths.whisperModel);
console.log('✓ Modelo de Whisper (small)');

unzipInto(need('piper_windows_amd64.zip'), dirname(paths.piperExe), 'piper.exe');
place('es_ES-davefx-medium.onnx', paths.piperVoice);
place('es_ES-davefx-medium.onnx.json', `${paths.piperVoice}.json`);
// La configuracion publicada ahora trae diptongos ingleses de varios caracteres (formato de Piper 1.5)
// que el piper.exe de Windows rechaza. El espanol no los usa: se quitan.
{
  const cfgPath = `${paths.piperVoice}.json`;
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as { phoneme_id_map: Record<string, number[]> };
  for (const k of Object.keys(cfg.phoneme_id_map)) if ([...k].length > 1) delete cfg.phoneme_id_map[k];
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
}
console.log('✓ Piper y voz es_ES-davefx');

// vosk-browser necesita el modelo como .tar.gz con la carpeta del modelo dentro.
const wakeDir = dirname(paths.wakeModel);
rmSync(wakeDir, { recursive: true, force: true });
mkdirSync(wakeDir, { recursive: true });
tar(['-xf', need('vosk-model-small-es-0.42.zip')], wakeDir);
const modelDir = readdirSync(wakeDir).find((n) => statSync(join(wakeDir, n)).isDirectory());
if (!modelDir) throw new Error('El modelo de Vosk no tiene carpeta');
tar(['-czf', 'vosk-model-small-es.tar.gz', modelDir], wakeDir);
rmSync(join(wakeDir, modelDir), { recursive: true, force: true });
console.log('✓ Modelo de la palabra «Atlas»');
console.log('Voz lista. Reinicia el servidor de Personal OS.');
