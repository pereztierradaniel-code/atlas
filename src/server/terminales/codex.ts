// Codex no deja fijar el id de la conversación al empezar (paso 1): se busca en ~/.codex/sessions el
// archivo nuevo cuya primera línea (session_meta) tenga la misma carpeta de trabajo. De ese archivo
// solo se leen el id y la carpeta; nunca el contenido de la conversación.

import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

export const carpetaCodexPorDefecto = () => join(homedir(), '.codex', 'sessions');

const ARCHIVO = /^rollout-.*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const MAX_LECTURA = 64 * 1024;

const norm = (p: string) => (sep === '\\' ? p.replace(/\//g, '\\').toLowerCase() : p).replace(/[\\/]+$/, '');
const dos = (n: number) => String(n).padStart(2, '0');

function principio(ruta: string): string {
  const fd = openSync(ruta, 'r');
  try {
    const buf = Buffer.alloc(MAX_LECTURA);
    const n = readSync(fd, buf, 0, MAX_LECTURA, 0);
    const txt = buf.subarray(0, n).toString('utf8');
    const fin = txt.indexOf('\n');
    return fin === -1 ? txt : txt.slice(0, fin);
  } finally {
    closeSync(fd);
  }
}

/** Saca la carpeta de la línea session_meta sin depender de que la línea entera quepa en la lectura. */
function cwdDe(linea: string): string | null {
  const m = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(linea);
  if (!m) return null;
  try {
    return JSON.parse(m[1]!) as string;
  } catch {
    return null;
  }
}

/**
 * Id de la sesión de Codex que empezó en `cwd` a partir de `desdeMs`, saltando las ya reclamadas por
 * otras terminales. Mira las carpetas del día de hoy y de ayer (por si se cruzó la medianoche).
 */
export function buscarSesionCodex(raiz: string, cwd: string, desdeMs: number, reclamados: ReadonlySet<string>, ahora = new Date()): string | null {
  const objetivo = norm(cwd);
  const dias = [ahora, new Date(ahora.getTime() - 86_400_000)];
  const candidatos: { id: string; t: number }[] = [];
  for (const d of dias) {
    const dir = join(raiz, String(d.getFullYear()), dos(d.getMonth() + 1), dos(d.getDate()));
    let nombres: string[];
    try {
      nombres = readdirSync(dir);
    } catch {
      continue;
    }
    for (const nombre of nombres) {
      const m = ARCHIVO.exec(nombre);
      if (!m || reclamados.has(m[1]!.toLowerCase())) continue;
      const ruta = join(dir, nombre);
      try {
        const st = statSync(ruta);
        const t = st.birthtimeMs || st.mtimeMs;
        if (t < desdeMs - 2000) continue;
        const c = cwdDe(principio(ruta));
        if (c && norm(c) === objetivo) candidatos.push({ id: m[1]!.toLowerCase(), t });
      } catch {
        // archivo a medio escribir o sin permiso: se mira en la siguiente vuelta
      }
    }
  }
  candidatos.sort((a, b) => a.t - b.t);
  return candidatos[0]?.id ?? null;
}
