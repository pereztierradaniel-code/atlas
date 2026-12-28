// Bloc de notas (rediseño 2026-12, entrega C): cada nota es un .md de la bóveda de Obsidian en
// «Personal/Notas rápidas/». Se abre desde el botón de la cabecera (evento «pos:notas»), guarda solo
// a los 800 ms y, si la nota cambió en Obsidian mientras tanto, avisa (409) en lugar de pisarla.
// Borrar la manda a «Papelera/» de la bóveda. La tabla antigua `notes` sigue en la base, sin borrar.

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, NotebookPen, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrefs } from '../lib/prefs';
import { Button } from './ui';
import { useToast } from './Toast';

export const EVENTO_NOTAS = 'pos:notas';
export const abrirNotas = () => window.dispatchEvent(new Event(EVENTO_NOTAS));

type Item = { path: string; title: string; mtime: string };
interface Draft {
  path: string | null;
  title: string;
  body: string;
  mtime: string | null;
}
const EMPTY: Draft = { path: null, title: '', body: '', mtime: null };
const GUARDA_MS = 800;

export function NotesPanel() {
  const prefs = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const lista = useQuery({ queryKey: ['quickNotes'], queryFn: () => api.get<Item[]>('/vault/quick-notes'), enabled: open });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflicto, setConflicto] = useState(false);
  const [estado, setEstado] = useState<'guardado' | 'sin-guardar' | 'guardando'>('guardado');
  const rev = useRef(0);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;

  useEffect(() => {
    const abrir = () => setOpen(true);
    window.addEventListener(EVENTO_NOTAS, abrir);
    return () => window.removeEventListener(EVENTO_NOTAS, abrir);
  }, []);

  // Guardados en fila: cada uno sale con la versión (ruta y fecha) que devolvió el anterior,
  // así una escritura lenta no provoca un 409 falso ni crea la misma nota dos veces.
  const notaId = useRef(0);
  const meta = useRef<{ id: number; path: string; mtime: string } | null>(null);
  const cola = useRef<Promise<unknown>>(Promise.resolve());
  const cambiarNota = (d: Draft | null) => {
    notaId.current++;
    meta.current = null;
    setDraft(d);
  };
  const guardar = (d: Draft): Promise<boolean> => {
    const id = notaId.current;
    const run = cola.current.then(() => guardarYa(id, d));
    cola.current = run.catch(() => undefined);
    return run;
  };

  const guardarYa = async (id: number, d0: Draft): Promise<boolean> => {
    if (id !== notaId.current) return false; // ya se cambió de nota
    const ultimo = draftRef.current ?? d0;
    const m = meta.current?.id === id ? meta.current : null;
    const d: Draft = { ...ultimo, path: m?.path ?? ultimo.path, mtime: m?.mtime ?? ultimo.mtime };
    if (!d.title.trim()) {
      setError('Escribe un título');
      return false;
    }
    const sent = rev.current;
    setEstado('guardando');
    try {
      const r = d.path
        ? await api.put<Item>('/vault/quick-notes', { path: d.path, title: d.title, body: d.body, expectedMtime: d.mtime })
        : await api.post<Item>('/vault/quick-notes', { title: d.title, body: d.body });
      setError(null);
      if (id !== notaId.current) return true;
      meta.current = { id, path: r.path, mtime: r.mtime };
      setDraft((cur) => (cur ? { ...cur, path: r.path, mtime: r.mtime } : cur));
      setEstado(rev.current === sent ? 'guardado' : 'sin-guardar');
      void qc.invalidateQueries({ queryKey: ['quickNotes'] });
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConflicto(true);
      setError((e as Error).message);
      setEstado('sin-guardar');
      return false;
    }
  };

  // Guardado automático a los 800 ms de dejar de escribir (las nuevas, en cuanto tienen título).
  useEffect(() => {
    if (!draft || estado !== 'sin-guardar' || conflicto || (!draft.path && !draft.title.trim())) return;
    const t = setTimeout(() => void guardar(draft), GUARDA_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, estado, conflicto]);

  const edit = (patch: Partial<Draft>) => {
    rev.current++;
    setEstado('sin-guardar');
    setDraft((d) => (d ? { ...d, ...patch } : d));
  };

  const abrirNota = async (it: Item) => {
    try {
      const n = await api.get<{ path: string; title: string; body: string; mtime: string }>(`/vault/quick-note?path=${encodeURIComponent(it.path)}`);
      cambiarNota({ path: n.path, title: n.title, body: n.body, mtime: n.mtime });
      setEstado('guardado');
      setConflicto(false);
      setError(null);
    } catch (e) {
      toast.show((e as Error).message, 'error');
    }
  };

  const salir = async () => {
    const d = draftRef.current;
    if (d && estado === 'sin-guardar' && !conflicto && (d.title.trim() || d.body.trim())) {
      // Sin título, la primera línea hace de título para no perder la nota.
      const titulo = d.title.trim() || d.body.trim().split('\n')[0]!.slice(0, 80);
      draftRef.current = { ...d, title: titulo };
      if (!(await guardar(draftRef.current))) return false;
    }
    else if (d && estado === 'sin-guardar' && !window.confirm('Hay cambios sin guardar. ¿Salir igualmente?')) return false;
    cambiarNota(null);
    setError(null);
    setConflicto(false);
    return true;
  };
  const close = async () => {
    if (await salir()) setOpen(false);
  };
  const recargar = async () => {
    if (!draft?.path) return;
    await abrirNota({ path: draft.path, title: draft.title, mtime: '' });
  };
  const del = async () => {
    if (!draft?.path || !window.confirm('¿Mandar esta nota a la Papelera de la bóveda?')) return;
    try {
      const r = await api.del(`/vault/quick-notes?path=${encodeURIComponent(draft.path)}`);
      void r;
      toast.show('Nota movida a la Papelera de la bóveda', 'success');
      cambiarNota(null);
      void qc.invalidateQueries({ queryKey: ['quickNotes'] });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!open) return null;

  return (
    <section
      className="notes-panel"
      aria-label="Bloc de notas"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (draft) void salir();
        else void close();
      }}
    >
      <header className="notes-head">
        {draft ? (
          <Button size="sm" variant="ghost" icon aria-label="Volver a la lista de notas" onClick={() => void salir()}>
            <ArrowLeft size={16} />
          </Button>
        ) : (
          <NotebookPen size={16} aria-hidden />
        )}
        <strong className="grow small">{draft ? (draft.path ? 'Nota' : 'Nueva nota') : 'Notas rápidas'}</strong>
        {!draft && (
          <Button size="sm" variant="ghost" icon aria-label="Nueva nota" onClick={() => (cambiarNota({ ...EMPTY }), setEstado('guardado'))}>
            <Plus size={16} />
          </Button>
        )}
        <Button size="sm" variant="ghost" icon aria-label="Cerrar bloc de notas" onClick={() => void close()}>
          <X size={16} />
        </Button>
      </header>

      {draft ? (
        <div className="notes-body">
          <input className="input" aria-label="Título de la nota" placeholder="Título" maxLength={120} autoFocus={!draft.path} value={draft.title} onChange={(e) => edit({ title: e.target.value })} />
          <textarea className="textarea notes-text" aria-label="Texto de la nota" placeholder="Escribe aquí…" value={draft.body} onChange={(e) => edit({ body: e.target.value })} />
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {conflicto && (
            <Button size="sm" onClick={() => void recargar()}>
              <RotateCcw size={14} aria-hidden /> Cargar la versión de Obsidian
            </Button>
          )}
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="xsmall faint" aria-live="polite">
              {estado === 'guardando' ? 'Guardando…' : estado === 'sin-guardar' ? 'Sin guardar' : draft.path ? 'Guardado en la bóveda' : 'Escribe un título para guardar'}
            </span>
            {draft.path && (
              <Button size="sm" variant="ghost" onClick={() => void del()}>
                <Trash2 size={14} aria-hidden /> Borrar
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="notes-body">
          <p className="xsmall faint">En tu bóveda de Obsidian, carpeta «Personal/Notas rápidas».</p>
          {lista.isLoading ? (
            <p className="small muted">Cargando…</p>
          ) : lista.error ? (
            <p className="small" role="alert">
              {(lista.error as Error).message}
            </p>
          ) : !lista.data?.length ? (
            <p className="small muted">Aún no hay notas. Pulsa + para escribir la primera.</p>
          ) : (
            <ul className="list">
              {lista.data.map((n) => (
                <li key={n.path}>
                  <button type="button" className="notes-item" onClick={() => void abrirNota(n)}>
                    <span className="truncate small">{n.title}</span>
                    <span className="xsmall faint">{prefs.dateShort(prefs.dateOf(n.mtime))}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
