// Rutas de voz de Atlas. Pasan por el inicio de sesion y el anti-CSRF del dashboard.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { z } from 'zod';
import { isPcm16Wav } from '../../shared/voice';
import { ApiError } from '../http';
import { VoiceBusyError, type VoiceBackend } from '../voice/voice';

/** ~60 s de voz a 16 kHz mono 16 bits. */
const MAX_WAV = 2 * 1024 * 1024;
const ttsSchema = z.object({ text: z.string().trim().min(1).max(4000) });

function fail(e: unknown): never {
  if (e instanceof VoiceBusyError) throw new ApiError(409, e.message);
  throw new ApiError(503, (e as Error).message || 'La voz no está disponible');
}

export function atlasVoiceRoutes(voice: VoiceBackend): Hono {
  const app = new Hono();

  app.get('/atlas/voice', (c) => c.json(voice.status()));

  app.post('/atlas/voice/stt', async (c) => {
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.length > MAX_WAV) throw new ApiError(400, 'Audio demasiado largo (máximo 60 s)');
    if (!isPcm16Wav(buf)) throw new ApiError(400, 'Audio no válido (se espera WAV de 16 bits)');
    const text = await voice.transcribe(buf).catch(fail);
    return c.json({ text });
  });

  app.post('/atlas/voice/tts', async (c) => {
    const parsed = ttsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, 'Datos no válidos');
    const wav = await voice.speak(parsed.data.text).catch(fail);
    return c.body(wav as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' });
  });

  // Modelo de la palabra «Atlas» (lo descarga la pantalla una vez y lo guarda en cache).
  app.get('/atlas/voice/wake-model', async (c) => {
    const path = voice.wakeModelPath();
    if (!path) throw new ApiError(404, 'Falta el modelo de la palabra «Atlas»');
    const { size } = await stat(path);
    const body = Readable.toWeb(createReadStream(path)) as ReadableStream;
    return c.body(body, 200, { 'Content-Type': 'application/gzip', 'Content-Length': String(size), 'Cache-Control': 'private, max-age=604800' });
  });

  return app;
}
