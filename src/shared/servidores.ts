// Vista previa de Terminales: qué webs locales (servidores de desarrollo) se pueden mostrar.
// Solo http al propio PC (localhost, 127.0.0.1, [::1]) con puerto, nunca con usuario ni contraseña,
// y nunca a un puerto reservado (el propio Personal OS). Lo usan el servidor, el cliente y Electron.

const HOSTS_LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Cuántas direcciones recuerda cada terminal (las más recientes primero). */
export const MAX_SERVIDORES = 5;

/** true si `url` es una web local que se puede mostrar en la vista previa. */
export function esDireccionLocal(url: string, reservados: readonly number[] = []): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' || u.username || u.password) return false;
  if (!HOSTS_LOCALES.has(u.hostname)) return false;
  const puerto = Number(u.port);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) return false;
  return !reservados.includes(puerto);
}

const PATRON = /http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}[^\s"'<>()\[\]{}]*/g;

/** Direcciones locales que aparecen en la pantalla de una terminal, normalizadas y sin repetir. */
export function detectarServidores(lineas: readonly string[], reservados: readonly number[] = []): string[] {
  const vistas: string[] = [];
  for (const linea of lineas) {
    for (const m of linea.matchAll(PATRON)) {
      const limpia = m[0].replace(/[.,;:!?]+$/, '');
      if (!esDireccionLocal(limpia, reservados)) continue;
      const norm = new URL(limpia).href;
      if (!vistas.includes(norm)) vistas.push(norm);
    }
  }
  return vistas;
}

/** Junta las nuevas delante de las de antes; si nada cambia, devuelve la misma lista. */
export function acumularServidores(antes: readonly string[], nuevas: readonly string[]): string[] {
  const resultado = [...nuevas, ...antes.filter((u) => !nuevas.includes(u))].slice(0, MAX_SERVIDORES);
  const igual = resultado.length === antes.length && resultado.every((u, i) => u === antes[i]);
  return igual ? (antes as string[]) : resultado;
}
