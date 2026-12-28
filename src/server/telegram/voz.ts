// Voz de Atlas en los avisos fijos (sin IA): arranques escritos que van rotando, y recortes de texto.

const ARRANQUES = {
  hecho: ['Jefe, uno menos.', 'Jefe, trabajo rematado.', 'Jefe, esto ya está.'],
  fallo: ['Jefe, algo ha petado.', 'Jefe, malas noticias.', 'Jefe, tenemos un tropiezo.'],
  ayuda: ['Jefe, te necesitan.', 'Jefe, toca echar un cable.', 'Jefe, sin ti no avanza.'],
  agenda: ['Jefe, que no se te pase:', 'Jefe, ojo a esto:', 'Jefe, agenda al habla:'],
} as const;

export type TipoVoz = keyof typeof ARRANQUES;

/** El mismo texto da siempre el mismo arranque; textos distintos lo van alternando. */
export function arranque(tipo: TipoVoz, semilla: string): string {
  let h = 0;
  for (const c of semilla) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  const lista = ARRANQUES[tipo];
  return lista[h % lista.length]!;
}

/** Aviso corto: un emoji, el arranque de Atlas y la frase. */
export const aviso = (emoji: string, tipo: TipoVoz, frase: string): string => `${emoji} ${arranque(tipo, frase)} ${frase}`;

const limpiar = (s: string) => s.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();

export function recortar(s: string, max: number): string {
  const t = limpiar(s);
  return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

/** Primera frase de un texto libre (notas de una tarea), sin HTML. */
export function primeraFrase(s: string | null | undefined, max = 160): string {
  const linea = sinHtml(s).split(/\n/).map((l) => l.replace(/^\s*(?:[-*+#>]+)\s*/, '').trim()).find(Boolean) ?? '';
  return linea ? recortar(linea.split(/(?<=[.!?])\s+/)[0]!, max) : '';
}

/** Las descripciones de Google Calendar pueden venir en HTML. */
export function sinHtml(s: string | null | undefined): string {
  return (s ?? '')
    .replace(/<(?:br|\/p|\/div|\/li)\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();
}

/** Las 3 primeras viñetas del resumen de un informe; sin viñetas, sus 3 primeras frases. */
export function tresConclusiones(resumen: string | null | undefined): string[] {
  const texto = (resumen ?? '').trim();
  if (!texto) return [];
  const vinetas = texto
    .split('\n')
    .map((l) => /^\s*(?:[-*+•]|\d+[.)])\s+(.+)$/.exec(l)?.[1])
    .filter((l): l is string => !!l);
  const partes = vinetas.length ? vinetas : texto.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  return partes.slice(0, 3).map((p) => recortar(p, 200));
}
