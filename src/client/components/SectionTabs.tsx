import { useEffect, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Inbox } from 'lucide-react';
import type { Seccion } from '../lib/routes';

/** Fila de pestañas de una sección (DISENO §1 y §8): se desliza de lado en móvil y centra la activa. */
export function SectionTabs({ seccion, value }: { seccion: Seccion; value: string }) {
  const navigate = useNavigate();
  const tabs = seccion.tabs ?? [];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const i = tabs.findIndex((t) => t.key === value);
    const el = refs.current[i];
    const w = wrap.current;
    if (!el || !w || w.scrollWidth <= w.clientWidth) return;
    w.scrollTo({ left: el.offsetLeft - (w.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' });
  }, [value, tabs]);

  const go = (k: string) => navigate(`${seccion.to}/${k}`);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (i + dir + tabs.length) % tabs.length;
    go(tabs[next]!.key);
    refs.current[next]?.focus();
  };

  return (
    <div className="sec-tabs" ref={wrap}>
      <div role="tablist" aria-label={`Apartados de ${seccion.label}`}>
        {tabs.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${t.key}`}
            aria-selected={value === t.key}
            aria-controls={`panel-${t.key}`}
            tabIndex={value === t.key ? 0 : -1}
            onClick={() => go(t.key)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Panel de la pestaña activa. */
export function TabPanel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} className="stack" style={{ gap: 20 }}>
      {children}
    </div>
  );
}

/** Estado vacío de una pantalla que aún no está construida (DISENO §7: una frase y la acción). */
export function Proximamente({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card proximamente">
      <div className="empty">
        <Inbox size={22} aria-hidden />
        <strong>{title}</strong>
        <div>{children}</div>
      </div>
    </section>
  );
}
