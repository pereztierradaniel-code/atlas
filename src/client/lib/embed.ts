// Personal OS dentro de Atlas (capa de cristal): se abre en un iframe con `/?embed=atlas&tema=<tema>`.
// Solo cuenta si de verdad está dentro de un marco; abierto desde Google sigue con su estilo de siempre.

export type GlassTema = 'azul' | 'verde' | 'rojo';
const TEMAS: readonly GlassTema[] = ['azul', 'verde', 'rojo'];

/** Mensajes entre Atlas y el Personal OS incrustado (mismo origen). */
export type EmbedMsg = { tipo: 'atlas-tema'; tema: GlassTema } | { tipo: 'pos-cerrar' };

export function leerEmbed(search: string, enMarco: boolean): { glass: boolean; tema: GlassTema } {
  const q = new URLSearchParams(search);
  const tema = q.get('tema');
  return {
    glass: enMarco && q.get('embed') === 'atlas',
    tema: TEMAS.includes(tema as GlassTema) ? (tema as GlassTema) : 'azul',
  };
}

const enMarco = (() => {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
})();

const inicial = typeof window === 'undefined' ? { glass: false, tema: 'azul' as GlassTema } : leerEmbed(window.location.search, enMarco);

/** true si este Personal OS se ve dentro de Atlas con la piel de cristal (se decide una vez al cargar). */
export const EMBED_GLASS = inicial.glass;

export function esMensajeEmbed(data: unknown): data is EmbedMsg {
  if (!data || typeof data !== 'object') return false;
  const d = data as { tipo?: unknown; tema?: unknown };
  return d.tipo === 'pos-cerrar' || (d.tipo === 'atlas-tema' && TEMAS.includes(d.tema as GlassTema));
}

/** Aplica la piel de cristal al documento y escucha los cambios de tema que manda Atlas. */
export function instalarEmbed(): void {
  if (!EMBED_GLASS) return;
  const root = document.documentElement;
  root.dataset.skin = 'glass';
  root.dataset.tema = inicial.tema;
  window.addEventListener('message', (e) => {
    if (e.origin !== window.location.origin || e.source !== window.parent || !esMensajeEmbed(e.data)) return;
    if (e.data.tipo === 'atlas-tema') root.dataset.tema = e.data.tema;
  });
  // Escape cierra la capa de cristal (salvo que haya un diálogo abierto dentro, que se cierra él primero).
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open], [role="dialog"]')) return;
    window.parent.postMessage({ tipo: 'pos-cerrar' } satisfies EmbedMsg, window.location.origin);
  });
}

/** Origen de la página que carga una ventana de cristal (`src` relativo = el de Atlas). Solo http(s); si no, null: no se habla con nadie. */
export function origenDelMarco(src: string, base: string): string | null {
  try {
    const u = new URL(src, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}
