// Cerebro: la boveda de Obsidian (segundo cerebro) como grafo en el que una arana digital camina en tiempo
// real hacia lo que Claude lee mientras trabaja. Solo lectura y sin necesidad de abrir Obsidian.

import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import '../styles/brain.css';
import { api } from '../lib/api';
import { Card, EmptyState, LoadingBlock } from '../components/ui';
import { BrainGraph } from './brain/BrainGraph';
import { Sphere, colorCarpeta } from './brain/Sphere';
import { topFolder } from './brain/graph';
import { NoteView, SearchResults, noteUrl } from './brain/NoteStudio';
import { brainHealth } from './brain/health';
import { CoverageRadar, HealthPanel, HeavyBars, SpiderLog, TaskPanel, folderStats } from './brain/panels';
import { useBrainData } from './brain/useBrainData';

const HOME_NOTE = 'Memoria/Indice.md';
const TASKS_NOTE = 'Tareas/EnCurso.md';

/** Ultima tarea «(en curso…)» de EnCurso.md, o la ultima entrada si no hay ninguna en curso. */
function currentTask(content: string | undefined): { title: string; status: string | null } | null {
  if (!content) return null;
  const heads = [...content.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]!.trim());
  const pick = [...heads].reverse().find((h) => /\(en curso/i.test(h)) ?? heads.at(-1);
  if (!pick) return null;
  const m = /^(?:\d{4}-\d{2}-\d{2}\s*·\s*)?(.*?)\s*(?:\(([^)]*)\))?$/.exec(pick);
  return { title: m?.[1] || pick, status: m?.[2] ?? null };
}

export function BrainPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [goal, setGoal] = useState<string | null>(null);
  const { graph, notes, canonical, visited, events, live, latest, historyReady, cambios } = useBrainData();
  const [vista, setVista] = useState<'arana' | 'esfera'>(() => (localStorage.getItem('pos.cerebroPantalla') === 'esfera' ? 'esfera' : 'arana'));
  useEffect(() => localStorage.setItem('pos.cerebroPantalla', vista), [vista]);
  const tasks = useQuery({ queryKey: ['vault', 'note', TASKS_NOTE], queryFn: () => api.get<{ content: string }>(`/vault/note?path=${encodeURIComponent(TASKS_NOTE)}`), retry: false });

  const selected = params.get('nota') ?? (notes.some((n) => n.path === HOME_NOTE) ? HOME_NOTE : notes[0]?.path ?? null);

  // Ultima actividad de la arana.
  const lastEvent = events.at(-1);

  // Cada lectura nueva de Claude (en vivo) manda a la arana alli y, si sigues a Claude, abre la nota.
  useEffect(() => {
    if (!latest) return;
    const path = canonical.get(latest.path.toLowerCase());
    setGoal(path ?? latest.path);
    if (follow && latest.kind === 'read' && path) navigate(noteUrl(path), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest]);

  if (graph.isPending) return <LoadingBlock lines={6} />;
  if (graph.isError) return <Card><EmptyState title="No se puede leer el cerebro">{graph.error.message}</EmptyState></Card>;
  if (!notes.length) return <Card><EmptyState title="El cerebro está vacío">No hay notas .md en la carpeta configurada (VAULT_PATH).</EmptyState></Card>;

  const visitedSet = new Set(visited);
  const stats = folderStats(notes, visitedSet);
  const health = brainHealth(notes, events);
  const links = notes.reduce((a, n) => a + n.links.length, 0);
  const heads = notes.reduce((a, n) => a + n.heads.length, 0);
  const words = notes.reduce((a, n) => a + n.words, 0);
  const tops = stats.map((s) => s.top);
  const current = notes.find((n) => n.path === selected);
  const task = currentTask(tasks.data?.content);
  const reads = new Set(events.filter((e) => e.kind === 'read').map((e) => e.path)).size;
  const writes = new Set(events.filter((e) => e.kind === 'write').map((e) => e.path)).size;
  const searches = events.filter((e) => e.kind === 'search').length;
  // La araña va adonde manda Claude (y no a una nota elegida a mano): sus pisadas llevan el color de lo que hace.
  const deClaude = latest !== null && goal === (canonical.get(latest.path.toLowerCase()) ?? latest.path);
  const choose = (path: string) => {
    setGoal(path);
    navigate(noteUrl(path));
  };

  return (
    <div className="brain">
      <header className="brain-top">
        <span className="brain-title">
          CEREBRO <em>// CADA PROYECTO, UNA NEBULOSA</em>
        </span>
        <span>
          araña <b className={lastEvent ? 'brain-ok' : ''}>● {lastEvent ? (lastEvent.kind === 'write' ? 'editando' : lastEvent.kind === 'search' ? 'buscando' : 'leyendo') : 'en reposo'}</b>
        </span>
        <label className="brain-follow">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> seguir a Claude
        </label>
        <span className="brain-spacer" />
        <Kpi label="notas" value={notes.length} color="var(--b-white)" />
        <Kpi label="enlaces" value={links} color="var(--b-pink)" />
        <Kpi label="secciones" value={heads} color="var(--b-cyan)" />
        <Kpi label="leídas" value={`${visited.length}/${notes.length}`} color="var(--b-green)" />
        <Kpi label="palabras" value={`${(words / 1000).toFixed(1)}k`} color="var(--b-amber)" />
      </header>

      <nav className="brain-tabs" aria-label="Carpetas del cerebro">
        <button type="button" aria-pressed={focus === null} onClick={() => setFocus(null)}>
          todas
        </button>
        {tops.map((t) => (
          <button key={t || 'raiz'} type="button" aria-pressed={focus === t} onClick={() => setFocus(t)}>
            {t ? t.toLowerCase() : 'raíz'}
          </button>
        ))}
      </nav>

      <section className="brain-stage">
        <div className={vista === 'arana' ? 'brain-graph con-arana' : 'brain-graph'}>
          <div className="brain-stagehead">
            <h2>
              {String(tops.indexOf(topFolder(current?.folder ?? '')) + 1).padStart(2, '0')} {(topFolder(current?.folder ?? '') || 'raíz').toUpperCase()}
            </h2>
            <p>
              {current ? `${current.title}.md · ${current.words} palabras · ${current.links.length} enlaces` : '—'}
              {lastEvent ? ` · araña: ${lastEvent.path || '(raíz)'}` : ''}
            </p>
          </div>
          <div className="seg-vista" role="group" aria-label="Vista del cerebro">
            <button type="button" aria-pressed={vista === 'arana'} onClick={() => setVista('arana')}>
              Araña
            </button>
            <button type="button" aria-pressed={vista === 'esfera'} onClick={() => setVista('esfera')}>
              Esfera
            </button>
          </div>
          {vista === 'esfera' ? (
            <Sphere notes={notes} tops={tops} selected={selected} focusFolder={focus} query={query} pulsos={cambios} onSelect={choose} />
          ) : (
            <BrainGraph notes={notes} target={goal} selected={selected} visited={visited} historyReady={historyReady} focusFolder={focus} onSelect={choose} activity={deClaude ? latest : null} />
          )}
          <div className="cambios-recientes">
            <h3>Cambios recientes</h3>
            {cambios.length ? (
              <ul>
                {cambios.slice(0, 5).map((c) => (
                  <li key={c.path}>
                    <button type="button" onClick={() => choose(canonical.get(c.path.toLowerCase()) ?? c.path)}>
                      <i style={{ background: colorCarpeta(topFolder(c.path.split('/').slice(0, -1).join('/')), tops) }} aria-hidden />
                      {c.path.split('/').at(-1)!.replace(/\.md$/i, '')}
                    </button>
                    <span>{new Date(c.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Lo que cambies en Obsidian aparece aquí al momento.</p>
            )}
          </div>
        </div>

        <aside className="brain-studio" aria-label="Nota abierta">
          <div className="brain-bar">
            <span className="brain-dots" aria-hidden>
              <i /> <i /> <i />
            </span>
            <label className="sr-only" htmlFor="brain-index">
              Índice de notas
            </label>
            <select id="brain-index" value={selected ?? ''} onChange={(e) => choose(e.target.value)}>
              {notes.map((n) => (
                <option key={n.path} value={n.path}>
                  {n.path}
                </option>
              ))}
            </select>
            <span className={live ? 'brain-ok' : 'brain-dim'}>● {live ? 'en vivo' : 'sin conexión'}</span>
          </div>
          <div className="brain-studio-body">{query.trim().length >= 2 ? <SearchResults query={query.trim()} selected={selected} /> : selected && <NoteView path={selected} />}</div>
          <div className="brain-cards">
            <Stat label="notas leídas" value={reads} hint="por Claude" color="var(--b-green)" />
            <Stat label="notas editadas" value={writes} hint="por Claude" color="var(--b-pink)" />
            <Stat label="búsquedas" value={searches} hint="en el cerebro" color="var(--b-amber)" />
          </div>
        </aside>
      </section>

      <section className="brain-bottom">
        <SpiderLog events={events} live={live} />
        <CoverageRadar coverage={health.coverage} />
        <HeavyBars health={health} onSelect={choose} />
        <HealthPanel health={health} onSelect={choose} />
        <TaskPanel title={task?.title ?? null} status={task?.status ?? null}>
          <label className="brain-search">
            <span aria-hidden>&gt;</span>
            <span className="sr-only">Buscar en el cerebro</span>
            <input type="search" placeholder="buscar en el cerebro_" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={200} />
          </label>
        </TaskPanel>
      </section>
    </div>
  );
}

function Kpi({ label, value, color }: { label: string; value: string | number; color: string }) {
  return (
    <div className="brain-kpi">
      <span>{label}</span>
      <strong style={{ color }}>{value}</strong>
    </div>
  );
}

function Stat({ label, value, hint, color }: { label: string; value: number; hint: string; color: string }) {
  return (
    <div className="brain-card" style={{ borderColor: color }}>
      <small>{label}</small>
      <strong style={{ color }}>{value}</strong>
      <span>{hint}</span>
    </div>
  );
}
