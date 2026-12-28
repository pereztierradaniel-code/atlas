// Timbre gratuito: una llamada de Telegram hecha por CallMeBot (servicio de un tercero, no oficial).
// A ese servicio solo le llegan el usuario de Dani y un texto fijo; el motivo va por el bot de Atlas.

export const TEXTO_TIMBRE = 'Atlas te llama. Mira Telegram.';

export type Timbre = () => Promise<void>;

/** null si ATLAS_LLAMADAS_USUARIO no es un nombre de usuario de Telegram (los teléfonos no se aceptan, para no darlos). */
export function crearTimbre(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): Timbre | null {
  const usuario = env.ATLAS_LLAMADAS_USUARIO?.trim().replace(/^@/, '') ?? '';
  if (!/^[A-Za-z]\w{4,31}$/.test(usuario)) return null;
  const q = new URLSearchParams({ user: `@${usuario}`, text: TEXTO_TIMBRE, lang: 'es-ES-Standard-A', rpt: '2', cc: 'no' });
  return async () => {
    let status: number;
    try {
      const res = await fetchImpl(`https://api.callmebot.com/start.php?${q}`, { signal: AbortSignal.timeout(90_000) });
      status = res.status;
      await res.body?.cancel();
    } catch (err) {
      // Sin detalles: el mensaje podría llevar la dirección con el usuario.
      throw new Error(`CallMeBot no contesta (${(err as Error).name})`);
    }
    if (status !== 200) throw new Error(`CallMeBot respondió ${status}`);
  };
}
