// Lector de feeds RSS 2.0 / Atom publicos (sin credenciales).

import { XMLParser } from 'fast-xml-parser';

export interface FeedEntry {
  title: string;
  url: string | null;
  publishedAt: string | null;
  summary: string | null;
  sourceName: string;
  thumbnailUrl?: string | null;
  author?: string | null;
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text' });

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function textOf(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object' && '#text' in (v as object)) return String((v as Record<string, unknown>)['#text']);
  return '';
}

/** Elimina etiquetas HTML y entidades basicas: el contenido externo se trata como texto plano. */
export function plainText(html: string, max = 400): string {
  const out = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/** Solo se aceptan enlaces http(s). */
export function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function isoOrNull(raw: string): string | null {
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function parseFeed(xml: string): FeedEntry[] {
  const doc = parser.parse(xml) as Record<string, any>;
  if (doc.rss?.channel) {
    const ch = doc.rss.channel;
    const sourceName = plainText(textOf(ch.title), 80) || 'RSS';
    return asArray(ch.item).map((it: any) => ({
      title: plainText(textOf(it.title), 300),
      url: safeUrl(textOf(it.link)),
      publishedAt: isoOrNull(textOf(it.pubDate) || textOf(it['dc:date'])),
      summary: plainText(textOf(it.description)) || null,
      sourceName,
    }));
  }
  if (doc.feed) {
    const f = doc.feed;
    const sourceName = plainText(textOf(f.title), 80) || 'Atom';
    return asArray(f.entry).map((e: any) => {
      const links = asArray(e.link) as any[];
      const link = links.find((l) => !l['@rel'] || l['@rel'] === 'alternate') ?? links[0];
      const media = e['media:group'];
      return {
        title: plainText(textOf(e.title), 300),
        url: safeUrl(link?.['@href']),
        publishedAt: isoOrNull(textOf(e.published) || textOf(e.updated)),
        summary: plainText(textOf(e.summary) || textOf(media?.['media:description'])) || null,
        sourceName,
        thumbnailUrl: safeUrl(media?.['media:thumbnail']?.['@url']),
        author: plainText(textOf(e.author?.name), 80) || null,
      };
    });
  }
  throw new Error('Formato de feed no reconocido');
}

export async function fetchFeed(url: string, timeoutMs = 10_000): Promise<FeedEntry[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'PersonalOS/0.1 (lector RSS personal)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const textBody = await res.text();
    if (textBody.length > 5_000_000) throw new Error('Feed demasiado grande');
    return parseFeed(textBody).filter((e) => e.title);
  } finally {
    clearTimeout(timer);
  }
}
