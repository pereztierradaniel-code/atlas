// Uso: npm run voice:smoke
// Prueba real de la voz local: Piper dice una frase y Whisper la vuelve a escribir. Muestra tiempos.

import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { downsample, encodeWav16 } from '../src/client/pages/atlas/voiceAudio';
import { LocalVoice } from '../src/server/voice/voice';

const voice = new LocalVoice();
console.log('Instalado:', voice.status());

const phrase = process.argv[2] ?? 'Hola Dani, soy Atlas. Hoy tienes tres tareas pendientes y una reunión a las cinco.';
let t = Date.now();
const wav = await voice.speak(phrase);
console.log(`Piper (arranque + frase): ${Date.now() - t} ms, ${wav.length} bytes`);
t = Date.now();
await voice.speak('Y esta es la segunda frase, con Piper ya cargado.');
console.log(`Piper (ya cargado): ${Date.now() - t} ms`);
writeFileSync(join(resolve('data/voice'), 'prueba-atlas.wav'), wav);

// WAV de Piper (16 bits mono) -> float -> 16 kHz para Whisper
const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
const rate = v.getUint32(24, true);
let off = 12;
while (off < wav.length - 8 && String.fromCharCode(...wav.subarray(off, off + 4)) !== 'data') off += 8 + v.getUint32(off + 4, true);
const n = v.getUint32(off + 4, true) / 2;
const f = new Float32Array(n);
for (let i = 0; i < n; i++) f[i] = v.getInt16(off + 8 + i * 2, true) / 32768;
const clip = new Uint8Array(encodeWav16(downsample(f, rate)));

t = Date.now();
const text = await voice.transcribe(clip);
console.log(`Whisper: ${Date.now() - t} ms (${(n / rate).toFixed(1)} s de audio)`);
console.log('Entendido:', text);
voice.shutdown();
