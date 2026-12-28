// Atlas ↔ oficina en la pantalla: abrir la oficina (ventana aparte en Electron, página en la web)
// y decidir qué avisos de la oficina se dicen en voz alta.
import type { AtlasChatAttachment, AtlasNotice } from '@shared/atlas';
import { post } from './useAtlasChat';

interface ShellOffice {
  openOffice?: (piso?: number) => Promise<boolean>;
  openNote?: (nota: string) => Promise<boolean>;
  backToAtlas?: () => Promise<void>;
}
const shell = (): ShellOffice | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as { atlasShell?: ShellOffice }).atlasShell);

/** Dirección de la oficina en la web (con el piso si se pide). */
export function oficinaHref(piso?: number): string {
  return piso && Number.isInteger(piso) && piso >= 1 && piso <= 9 ? `/oficina?piso=${piso}` : '/oficina';
}

/** En el escritorio abre la ventana de la oficina; en el navegador o el móvil, la página /oficina. */
export function abrirOficina(piso?: number): void {
  const s = shell();
  if (s?.openOffice) void s.openOffice(piso);
  else window.location.assign(oficinaHref(piso));
}

/** Desde la oficina: en el escritorio cierra su ventana y vuelve a Atlas; en la web, va a /atlas. */
export function volverAAtlas(): void {
  const s = shell();
  if (s?.backToAtlas) void s.backToAtlas();
  else window.location.assign('/atlas');
}

export const enEscritorio = (): boolean => !!shell()?.backToAtlas;

/** Dirección de una nota del segundo cerebro (null si la ruta no es relativa o sube con «..»). */
export function notaHref(nota: string): string | null {
  const n = nota.trim().replace(/\\/g, '/');
  if (!n || n.length > 400 || n.startsWith('/') || /^[a-z]:/i.test(n) || n.split('/').includes('..')) return null;
  return `/cerebro?nota=${encodeURIComponent(n)}`;
}

/** Abre una nota: en el escritorio, la ventana del OS (atlas:openNote); en la web, una pestaña nueva. */
export function abrirNota(nota: string): void {
  const href = notaHref(nota);
  if (!href) return;
  const s = shell();
  if (s?.openNote) void s.openNote(nota);
  else window.open(href, '_blank', 'noopener');
}

/** Botón «Abrir» de un mensaje con adjunto: nota del cerebro o documento web de la oficina. */
export function abrirAdjunto(a: AtlasChatAttachment): void {
  if (a.tipo === 'nota') abrirNota(a.ruta);
  else window.open(`/api/oficina/documentos/${encodeURIComponent(a.tareaId)}`, '_blank', 'noopener');
}

/** Avisos «terminado» con nota que llegaron después de abrir la pantalla y aún no se han abierto. */
export function notasParaAbrir(avisos: AtlasNotice[], abiertas: Set<string>, desde: number): string[] {
  const out: string[] = [];
  for (const a of avisos) {
    if (a.tipo !== 'terminado' || !a.nota || abiertas.has(a.id)) continue;
    abiertas.add(a.id);
    if (Date.parse(a.at) >= desde) out.push(a.nota);
  }
  return out;
}

/** Marca un aviso como visto (o todos); si falla, el aviso sigue en el panel y se reintenta al pulsar. */
export async function avisoVisto(id: string | 'todos'): Promise<void> {
  try {
    await post(`/api/atlas/avisos/${encodeURIComponent(id)}/visto`);
  } catch {
    /* sin red: no pasa nada */
  }
}

/**
 * Avisos que toca leer en voz alta: los que no se han dicho aún y llegaron después de abrir la
 * pantalla (al recargar no se repiten los antiguos). Marca como dichos los que devuelve.
 */
export function avisosParaDecir(avisos: AtlasNotice[], dichos: Set<string>, desde: number): AtlasNotice[] {
  const out: AtlasNotice[] = [];
  for (const a of avisos) {
    if (dichos.has(a.id)) continue;
    dichos.add(a.id);
    if (Date.parse(a.at) >= desde) out.push(a);
  }
  return out;
}
