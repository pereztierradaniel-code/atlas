// Llamada genérica a la API de bots de Telegram. El token va solo en la URL de la petición y nunca
// aparece en errores ni registros: se tapa con *** en cualquier texto que salga de aquí.

const TOKEN_SHAPE = /\d{6,}:[A-Za-z0-9_-]{30,}/g;

/** Quita el token (y cualquier cosa con forma de token) de un texto. */
export function ocultarToken(texto: string, token: string): string {
  const limpio = token ? texto.split(token).join('***') : texto;
  return limpio.replace(TOKEN_SHAPE, '***');
}

/** Error de Telegram sin token. `status` = código HTTP si Telegram respondió. */
export class ErrorTelegram extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ErrorTelegram';
  }
}

/** Llama a un método de la API y devuelve `result`. Lanza ErrorTelegram sin el token. */
export async function llamarTelegram<T = unknown>(
  token: string,
  metodo: string,
  params: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(`https://api.telegram.org/bot${token}/${metodo}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    throw new ErrorTelegram('No se pudo contactar con Telegram: ' + ocultarToken(String((err as Error)?.message ?? err), token));
  }
  const info = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!res.ok || info.ok === false) {
    throw new ErrorTelegram(`Telegram rechazó ${metodo} (${res.status}): ${ocultarToken(String(info.description ?? 'sin detalle'), token).slice(0, 200)}`, res.status);
  }
  // Una respuesta 200 sin ok:true no es una lista vacía: se trata como fallo (y el sondeo espera).
  if (info.ok !== true) throw new ErrorTelegram(`Respuesta inválida de Telegram en ${metodo}`, res.status);
  return info.result as T;
}

/** Descarga un archivo que ha mandado el usuario (nota de voz). Mismas garantías con el token, con tope de tamaño. */
export async function descargarArchivoTelegram(token: string, fileId: string, maxBytes: number, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const { file_path: ruta } = await llamarTelegram<{ file_path?: string }>(token, 'getFile', { file_id: fileId }, fetchImpl, AbortSignal.timeout(20_000));
  if (!ruta || !/^[\w./-]{1,300}$/.test(ruta) || ruta.includes('..')) throw new ErrorTelegram('Telegram no dio una ruta válida para el archivo');
  let datos: Uint8Array;
  try {
    const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${ruta}`, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`respuesta ${res.status}`);
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) {
      await res.body?.cancel();
      throw new Error('archivo demasiado grande');
    }
    datos = new Uint8Array(await res.arrayBuffer());
  } catch (err) {
    throw new ErrorTelegram('No se pudo descargar el archivo de Telegram: ' + ocultarToken(String((err as Error)?.message ?? err), token));
  }
  if (datos.length > maxBytes) throw new ErrorTelegram('El archivo de Telegram es demasiado grande');
  return datos;
}

/** Manda una foto (PNG) con su pie. Mismas garantías que llamarTelegram: el token nunca sale en errores. */
export async function enviarFotoTelegram(
  token: string,
  chatId: string,
  png: Buffer,
  pie: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', pie.slice(0, 1000));
  form.append('photo', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'captura.png');
  let res: Response;
  try {
    res = await fetchImpl(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form });
  } catch (err) {
    throw new ErrorTelegram('No se pudo contactar con Telegram: ' + ocultarToken(String((err as Error)?.message ?? err), token));
  }
  const info = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!res.ok || info.ok !== true) {
    throw new ErrorTelegram(`Telegram rechazó sendPhoto (${res.status}): ${ocultarToken(String(info.description ?? 'sin detalle'), token).slice(0, 200)}`, res.status);
  }
}

/** Manda un archivo como documento (la API de bots admite hasta 50 MB). */
export async function enviarDocumentoTelegram(token: string, chatId: string, datos: Buffer, nombre: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('document', new Blob([new Uint8Array(datos)]), nombre);
  let res: Response;
  try {
    res = await fetchImpl(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
  } catch (err) {
    throw new ErrorTelegram('No se pudo contactar con Telegram: ' + ocultarToken(String((err as Error)?.message ?? err), token));
  }
  const info = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!res.ok || info.ok !== true) {
    throw new ErrorTelegram(`Telegram rechazó sendDocument (${res.status}): ${ocultarToken(String(info.description ?? 'sin detalle'), token).slice(0, 200)}`, res.status);
  }
}
