// Panel «studio»: la nota abierta (Markdown con los [[enlaces]] navegables) o los resultados de la busqueda.

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from '../../lib/api';
import { LoadingBlock } from '../../components/ui';

interface NoteDetail {
  path: string;
  title: string;
  folder: string;
  mtime: string;
  content: string;
  links: Record<string, string | null>;
  backlinks: { path: string; title: string }[];
}

interface SearchHit {
  path: string;
  title: string;
  folder: string;
  snippet: string;
  inTitle: boolean;
}

export const noteUrl = (path: string) => `/cerebro?nota=${encodeURIComponent(path)}`;

/** decodeURIComponent que no rompe la pagina con un % mal formado en una nota. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// [[destino|alias]] -> enlace Markdown con el esquema propio wiki:, que luego resuelve el componente <a>.
function withWikiLinks(content: string): string {
  return content.replace(/(!?)\[\[([^\]\n]+?)\]\]/g, (_m, _embed: string, inner: string) => {
    const [target = '', alias] = inner.split('|');
    const label = (alias ?? target).trim().replace(/[[\]]/g, '');
    return `[${label}](wiki:${encodeURIComponent(target.trim())})`;
  });
}

/** Une una ruta relativa de un enlace Markdown con la carpeta de la nota. */
function joinVaultPath(folder: string, href: string): string | null {
  const parts = folder ? folder.split('/') : [];
  for (const part of safeDecode(href).split('/')) {
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export function SearchResults({ query, selected }: { query: string; selected: string | null }) {
  // Espera a que se deje de escribir para no buscar en cada tecla.
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(t);
  }, [query]);
  const search = useQuery({
    queryKey: ['vault', 'search', debounced],
    queryFn: () => api.get<{ hits: SearchHit[] }>(`/vault/search?q=${encodeURIComponent(debounced)}`),
  });

  if (search.isPending) return <LoadingBlock lines={3} />;
  if (search.isError) return <p className="brain-dim">{search.error.message}</p>;
  if (!search.data.hits.length) return <p className="brain-dim">Sin resultados para «{debounced}».</p>;
  return (
    <ul className="brain-hits" aria-label="Resultados de la búsqueda">
      {search.data.hits.map((h) => (
        <li key={h.path}>
          <Link to={noteUrl(h.path)} aria-current={h.path === selected ? 'page' : undefined}>
            <strong>{h.title}</strong> <span className="brain-dim">{h.folder || 'raíz'}</span>
            <small>{h.snippet}</small>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function NoteView({ path }: { path: string }) {
  const note = useQuery({
    queryKey: ['vault', 'note', path],
    queryFn: () => api.get<NoteDetail>(`/vault/note?path=${encodeURIComponent(path)}`),
  });

  useEffect(() => {
    if (note.data) document.title = `${note.data.title} · Cerebro · Personal OS`;
  }, [note.data]);

  if (note.isPending) return <LoadingBlock lines={8} />;
  if (note.isError) return <p className="brain-dim">No se puede abrir la nota: {note.error.message}</p>;
  const n = note.data;

  const components: Components = {
    a: ({ href = '', children }) => {
      if (href.startsWith('wiki:')) {
        const key = safeDecode(href.slice(5));
        const target = Object.hasOwn(n.links, key) ? n.links[key] : null;
        return target ? (
          <Link className="brain-tag link" to={noteUrl(target)}>
            {children}
          </Link>
        ) : (
          <span className="brain-tag missing" title="Esta nota todavía no existe">
            {children}
          </span>
        );
      }
      // Externos, tambien los que empiezan por // (otro dominio con el mismo protocolo).
      if (/^(https?:)?\/\//i.test(href))
        return (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      if (href.toLowerCase().endsWith('.md')) {
        const target = joinVaultPath(n.folder, href);
        return target ? <Link to={noteUrl(target)}>{children}</Link> : <span className="brain-tag missing">{children}</span>;
      }
      return <a href={href}>{children}</a>;
    },
    // Las imagenes de la boveda no se sirven (aun): se muestra su texto alternativo.
    img: ({ alt }) => <span className="brain-dim">[imagen{alt ? `: ${alt}` : ''}]</span>,
    code: ({ children }) => <code className="brain-tag flag">{children}</code>,
  };

  return (
    <article className="brain-article">
      <p className="brain-dim">
        {n.folder || 'raíz'} · modificada {new Date(n.mtime).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}
      </p>
      <h2>{n.title}</h2>
      <EditarNota path={path} content={n.content} mtime={n.mtime} />
      <div className="brain-md">
        <Markdown remarkPlugins={[remarkGfm]} components={components} urlTransform={(url) => (url.startsWith('wiki:') ? url : defaultUrlTransform(url))}>
          {withWikiLinks(n.content)}
        </Markdown>
      </div>
      <footer className="brain-backlinks">
        <h3>enlazan aquí ({n.backlinks.length})</h3>
        {n.backlinks.length ? (
          <ul>
            {n.backlinks.map((b) => (
              <li key={b.path}>
                <Link className="brain-tag link" to={noteUrl(b.path)}>
                  {b.title}
                </Link>{' '}
                <span className="brain-dim">{b.path}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="brain-dim">Ninguna nota enlaza a esta.</p>
        )}
      </footer>
    </article>
  );
}

/** «Abrir en Obsidian» y «Editar aquí»: guarda en el .md con control de cambios (409 si cambió en Obsidian). */
function EditarNota({ path, content, mtime }: { path: string; content: string; mtime: string }) {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ['vault', 'info'], queryFn: () => api.get<{ name: string }>('/vault/info'), staleTime: Infinity });
  const [texto, setTexto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const obsidian = info.data ? `obsidian://open?vault=${encodeURIComponent(info.data.name)}&file=${encodeURIComponent(path.replace(/\.md$/i, ''))}` : null;
  const guardar = async () => {
    if (texto === null) return;
    setGuardando(true);
    try {
      await api.put('/vault/note', { path, content: texto, expectedMtime: mtime });
      setTexto(null);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['vault'] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };
  return (
    <div className="brain-editar">
      <div className="row" style={{ gap: 8 }}>
        {obsidian && (
          <a className="btn" data-size="sm" data-variant="ghost" href={obsidian}>
            Abrir en Obsidian
          </a>
        )}
        {texto === null ? (
          <button type="button" className="btn" data-size="sm" data-variant="ghost" onClick={() => setTexto(content)}>
            Editar aquí
          </button>
        ) : (
          <>
            <button type="button" className="btn" data-size="sm" data-variant="primary" disabled={guardando} onClick={() => void guardar()}>
              Guardar en la bóveda
            </button>
            <button type="button" className="btn" data-size="sm" data-variant="ghost" onClick={() => (setTexto(null), setError(null))}>
              Cancelar
            </button>
          </>
        )}
      </div>
      {texto !== null && <textarea className="textarea brain-editor" aria-label={`Texto de ${path}`} value={texto} onChange={(e) => setTexto(e.target.value)} />}
      {error && (
        <p className="field-error" role="alert">
          {error}. Tu texto sigue aquí: cópialo si lo necesitas y pulsa Cancelar para ver la versión de Obsidian.
        </p>
      )}
    </div>
  );
}

