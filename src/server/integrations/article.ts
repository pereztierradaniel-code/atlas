// Texto completo de las noticias: la IA resume y valora el impacto economico con el
// contenido, no solo con el titular. Se descarga una vez por noticia y se guarda.
// - Solo http(s) publico: cada salto (redirecciones incluidas) se comprueba antes de
//   pedirlo, tambien la IP a la que resuelve el nombre (la URL viene de un feed).
// - El HTML se analiza en tiempo lineal: una pagina malformada no bloquea el servidor.
// - Los PDF no se leen (se quedan con el titular) y un fallo no rompe nada; se reintenta
//   pasadas unas horas.

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { economicRelevance } from '@shared/logic/news';
import type { NewsItem } from '@shared/types';
import type { AppContext } from '../context';

export type ArticleFetcher = (url: string) => Promise<{ kind: 'html'; html: string } | { kind: 'pdf' }>;

const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 12_000;
const RETRY_ERROR_MS = 6 * 3600_000;
/** Caracteres de texto que se guardan por noticia. */
export const CONTENT_MAX = 6000;

// ---------- Direcciones permitidas ----------

const BLOCKED = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2002::', 16], ['100::', 64],
] as const) BLOCKED.addSubnet(net, bits, 'ipv6');

/** IPv4 escrita dentro de una IPv6 (::ffff:7f00:1 o ::ffff:127.0.0.1). */
function mappedV4(ip: string): string | null {
  const m = /^::ffff:(.+)$/i.exec(ip);
  if (!m) return null;
  if (isIP(m[1]!) === 4) return m[1]!;
  const h = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(m[1]!);
  if (!h) return null;
  const [a, b] = [parseInt(h[1]!, 16), parseInt(h[2]!, 16)];
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}

export function isBlockedIp(ip: string): boolean {
  const v4 = isIP(ip) === 4 ? ip : mappedV4(ip);
  if (v4) return BLOCKED.check(v4, 'ipv4');
  return isIP(ip) === 6 ? BLOCKED.check(ip, 'ipv6') : true;
}

function hostOf(u: URL): string {
  return u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
}

/** Solo http(s) a nombres publicos: nada de localhost, nombres internos ni rangos privados. */
export function isPublicHttpUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = hostOf(u);
  if (!host || host === 'localhost' || /\.(localhost|local|internal|lan|home)$/.test(host)) return false;
  if (isIP(host)) return !isBlockedIp(host);
  return host.includes('.');
}

// ---------- Descarga ----------

type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;

/** Descargador con las comprobaciones de red; `fetchImpl` y `resolve` se pueden sustituir en pruebas. */
export function makeArticleFetcher(deps: { fetchImpl?: typeof fetch; resolve?: Resolver } = {}): ArticleFetcher {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolve: Resolver = deps.resolve ?? ((host) => lookup(host, { all: true }));
  return async (url) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      let current = url;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (!isPublicHttpUrl(current)) throw new Error('dirección no pública');
        const host = hostOf(new URL(current));
        if (!isIP(host)) {
          const addrs = await resolve(host);
          if (!addrs.length || addrs.some((a) => isBlockedIp(a.address))) throw new Error('el nombre apunta a una dirección no pública');
        }
        // Las redirecciones se siguen a mano para comprobar cada destino antes de pedirlo.
        const res = await fetchImpl(current, {
          signal: ctrl.signal,
          redirect: 'manual',
          headers: { 'User-Agent': 'Mozilla/5.0 (PersonalOS lector de noticias personal)', Accept: 'text/html,application/xhtml+xml' },
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          await res.body?.cancel();
          if (!location) throw new Error(`HTTP ${res.status} sin destino`);
          current = new URL(location, current).toString();
          continue;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const type = res.headers.get('content-type') ?? '';
        if (type.includes('application/pdf') || /\.pdf($|\?)/i.test(current)) {
          await res.body?.cancel();
          return { kind: 'pdf' };
        }
        if (type && !/html|xml|text\/plain/i.test(type)) throw new Error(`tipo no admitido: ${type}`);
        const reader = res.body?.getReader();
        if (!reader) return { kind: 'html', html: '' };
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_BYTES) {
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
        return { kind: 'html', html: Buffer.concat(chunks).toString('utf8') };
      }
      throw new Error('demasiadas redirecciones');
    } finally {
      clearTimeout(timer);
    }
  };
}

export const fetchArticle: ArticleFetcher = makeArticleFetcher();

// ---------- Extraccion del texto (tiempo lineal) ----------

interface Tag {
  start: number;
  end: number; // indice tras el '>'
  name: string; // en minusculas
  closing: boolean;
  raw: string; // la etiqueta entera (como mucho MAX_TAG caracteres)
}

const MAX_TAG = 4000;

/**
 * Recorre las etiquetas una sola vez. El siguiente '>' se recuerda en vez de buscarlo
 * desde cada '<': asi un documento lleno de '<' sin cerrar sigue siendo lineal.
 */
function* tags(h: string, from = 0): Generator<Tag> {
  let i = from;
  let gt = -2;
  for (;;) {
    const lt = h.indexOf('<', i);
    if (lt < 0) return;
    if (gt !== -1 && gt < lt) gt = h.indexOf('>', lt);
    if (gt < 0) return;
    const m = gt - lt <= MAX_TAG ? /^<(\/?)([a-zA-Z][\w-]{0,30})/.exec(h.slice(lt, lt + 34)) : null;
    if (m) {
      yield { start: lt, end: gt + 1, name: m[2]!.toLowerCase(), closing: m[1] === '/', raw: h.slice(lt, gt + 1) };
      i = gt + 1;
    } else i = lt + 1;
  }
}

/** Contenedores del texto principal, por orden de preferencia (BCE: <main>; Fed: #article). */
const CONTAINERS: ((t: Tag) => boolean)[] = [
  (t) => t.name === 'article',
  (t) => t.name === 'main',
  (t) => t.name === 'div' && /\bid="(?:article|content-detail|main-content)"/i.test(t.raw),
  (t) => t.name === 'div' && /\bclass="[^"]{0,500}\b(?:article-body|post-content|entry-content|article__body)\b/i.test(t.raw),
];
const DROP = new Set(['script', 'style', 'noscript', 'svg', 'nav', 'header', 'footer', 'aside', 'form', 'iframe', 'template']);
const INLINE = new Set(['a', 'b', 'strong', 'em', 'i', 'u', 'span', 'sup', 'sub', 'small', 'abbr', 'code', 'mark', 'time']);
const BLOCK = new Set(['p', 'div', 'br', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'td', 'th', 'table', 'section', 'blockquote', 'dd', 'dt', 'figure', 'figcaption', 'main', 'article']);

/** Trozo [inicio, fin) del contenedor principal; si no hay ninguno, el <body> o todo. */
function mainRange(h: string): [number, number] {
  const firsts: (Tag | undefined)[] = [];
  for (const t of tags(h)) {
    if (t.closing) continue;
    CONTAINERS.forEach((match, k) => {
      if (!firsts[k] && match(t)) firsts[k] = t;
    });
    if (firsts[0]) break;
  }
  const open = firsts.find(Boolean);
  if (open) {
    // Cierre equilibrado contando las etiquetas anidadas del mismo nombre.
    let depth = 0;
    for (const t of tags(h, open.start)) {
      if (t.name !== open.name) continue;
      depth += t.closing ? -1 : 1;
      if (depth === 0) return [open.start, t.end];
    }
    return [open.start, h.length];
  }
  const lower = h.toLowerCase();
  const body = lower.indexOf('<body');
  if (body < 0) return [0, h.length];
  const gt = lower.indexOf('>', body);
  const close = lower.lastIndexOf('</body>');
  return [gt < 0 ? body : gt + 1, close > body ? close : h.length];
}

function decode(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', euro: '€' };
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{1,10});/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    }
    return named[e.toLowerCase()] ?? all;
  });
}

/** Texto legible del contenido principal de una pagina (sin menus, scripts ni pie). */
export function extractArticleText(html: string, max = CONTENT_MAX): string {
  let h = html.length > MAX_BYTES ? html.slice(0, MAX_BYTES) : html;
  // Comentarios fuera (buscando cada cierre una sola vez).
  if (h.includes('<!--')) {
    let out = '';
    let pos = 0;
    for (let c = h.indexOf('<!--'); c >= 0; c = h.indexOf('<!--', pos)) {
      out += h.slice(pos, c);
      const end = h.indexOf('-->', c + 4);
      pos = end < 0 ? h.length : end + 3;
    }
    h = out + h.slice(pos);
  }
  const [from, to] = mainRange(h);
  h = h.slice(from, to);

  const parts: string[] = [];
  let pos = 0;
  let skip: string | null = null; // dentro de un bloque DROP: se ignora hasta su cierre
  for (const t of tags(h)) {
    if (skip) {
      if (t.closing && t.name === skip) {
        skip = null;
        pos = t.end;
      }
      continue;
    }
    parts.push(h.slice(pos, t.start));
    pos = t.end;
    if (!t.closing && DROP.has(t.name) && !t.raw.endsWith('/>')) skip = t.name;
    else parts.push(INLINE.has(t.name) ? '' : BLOCK.has(t.name) ? '\n' : ' ');
  }
  if (!skip) parts.push(h.slice(pos));

  const text = decode(parts.join(''))
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 200))}…`;
}

// ---------- Guardado ----------

/** Noticias con una descarga en curso (dos peticiones a la vez no la repiten). */
const inFlight = new Set<string>();

/**
 * Descarga y guarda el texto de las noticias que aun no lo tienen (4 a la vez) y
 * recalcula su relevancia. Las fallidas se reintentan pasadas 6 horas. Con `budgetMs`
 * vuelve como mucho en ese tiempo: lo que no haya llegado sigue en segundo plano y se
 * guarda al terminar.
 */
export async function ensureNewsContent(
  ctx: AppContext,
  items: NewsItem[],
  fetcher: ArticleFetcher = fetchArticle,
  opts: { budgetMs?: number } = {},
): Promise<void> {
  const now = ctx.now().getTime();
  const queue = items.filter(
    (n) => !n.isDemo && !inFlight.has(n.id) && (n.contentStatus === null || (n.contentStatus === 'error' && now - Date.parse(n.updatedAt) > RETRY_ERROR_MS)),
  );
  for (const n of queue) inFlight.add(n.id);
  const work = async (n: NewsItem) => {
    try {
      let content: string | null = null;
      let status: NonNullable<NewsItem['contentStatus']> = 'error';
      if (n.url && isPublicHttpUrl(n.url)) {
        try {
          const r = await fetcher(n.url);
          if (r.kind === 'pdf') status = 'pdf';
          else {
            content = extractArticleText(r.html) || null;
            status = content ? 'ok' : 'error';
          }
        } catch {
          status = 'error';
        }
      }
      const rel = economicRelevance(`${n.title} ${n.summary ?? ''} ${content ?? ''} ${n.sourceName}`);
      try {
        ctx.repos.news.update(n.id, { content, contentStatus: status, relevance: Math.max(n.relevance, rel.score), relevanceReasons: rel.reasons.length ? rel.reasons : n.relevanceReasons });
      } catch {
        // La noticia se borro mientras tanto: no hay nada que guardar.
      }
    } finally {
      inFlight.delete(n.id);
    }
  };
  // Cola con 4 trabajadores: una descarga lenta no frena a las demas.
  let next = 0;
  const worker = async () => {
    while (next < queue.length) await work(queue[next++]!);
  };
  const all = Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  if (opts.budgetMs === undefined) return void (await all);
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([all, new Promise<void>((r) => (timer = setTimeout(r, opts.budgetMs)))]);
  clearTimeout(timer);
}
