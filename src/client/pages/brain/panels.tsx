// Paneles inferiores del Cerebro: registro de la arana, cobertura por estructura, notas mas pesadas,
// salud del cerebro (anillo e indicadores) y tarea en curso.

import { useEffect, useState, type ReactNode } from 'react';
import { folderColor, topFolder, type GraphNote } from './graph';
import { HEAVY_BYTES, type BrainHealth, type Coverage } from './health';
import type { SpiderEvent } from './useSpiderActivity';
import { colorOfKey, type RGB } from './world';

const KIND = { read: ['read', '#3ee08f'], write: ['edit', '#f5b942'], search: ['find', '#3fd8e8'] } as const;

export function SpiderLog({ events, live }: { events: SpiderEvent[]; live: boolean }) {
  const last = events.slice(-11).reverse();
  return (
    <div className="brain-panel brain-log">
      <h4>
        registro de la araña <em className={live ? 'on' : ''}>{live ? 'en vivo' : 'sin conexión'}</em>
      </h4>
      {last.length ? (
        <ol aria-live="polite">
          {last.map((e, i) => (
            <li key={`${e.ts}-${i}`}>
              <span className="brain-faint">{new Date(e.ts).toLocaleTimeString('es-ES')}</span>{' '}
              <span style={{ color: KIND[e.kind][1] }}>{KIND[e.kind][0]}</span> {e.path || '(raíz)'}
            </li>
          ))}
        </ol>
      ) : (
        <p className="brain-dim">Esperando a Claude… cuando lea una nota del cerebro aparecerá aquí y la araña irá hacia ella.</p>
      )}
    </div>
  );
}

/** Carpetas de primer nivel con cuantas notas ha visitado la arana. */
export function folderStats(notes: GraphNote[], visited: Set<string>) {
  const tops = [...new Set(notes.map((n) => topFolder(n.folder)))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  return tops.map((top) => {
    const inside = notes.filter((n) => topFolder(n.folder) === top);
    return { top, label: top ? top.toLowerCase() : 'raíz', color: folderColor(top), total: inside.length, seen: inside.filter((n) => visited.has(n.path)).length };
  });
}

const rgb = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const short = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Radar de cobertura: un eje por estructura; capa cian = leído alguna vez, capa rosa = leído hoy. */
export function CoverageRadar({ coverage }: { coverage: Coverage[] }) {
  const cx = 100;
  const cy = 84;
  const R = 56;
  const n = Math.max(3, coverage.length);
  const pt = (i: number, r: number) => {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as const;
  };
  const ring = (k: number) => Array.from({ length: n }, (_, i) => pt(i, R * k).join(',')).join(' ');
  const shape = (f: (c: Coverage) => number) => coverage.map((c, i) => pt(i, R * Math.max(0.05, c.total ? f(c) / c.total : 0)).join(',')).join(' ');
  const total = coverage.reduce((s, c) => s + c.total, 0);
  const read = coverage.reduce((s, c) => s + c.read, 0);
  return (
    <div className="brain-panel">
      <h4>
        cobertura por estructura <em className="on">{total ? Math.round((read / total) * 100) : 0}%</em>
      </h4>
      <svg viewBox="0 0 200 172" className="brain-radar" role="img" aria-label={`Cobertura: ${read} de ${total} notas leídas por la araña`}>
        {[0.33, 0.66, 1].map((k) => (
          <polygon key={k} points={ring(k)} fill="none" stroke="#1f2a37" />
        ))}
        {coverage.map((c, i) => {
          const [x, y] = pt(i, R);
          return <line key={c.key} x1={cx} y1={cy} x2={x} y2={y} stroke="#141c26" />;
        })}
        <polygon points={shape((c) => c.read)} fill="rgba(63,216,232,.18)" stroke="#3fd8e8" strokeWidth={1.2} />
        <polygon points={shape((c) => c.today)} fill="rgba(255,79,126,.25)" stroke="#ff4f7e" strokeWidth={1} />
        {coverage.map((c, i) => {
          const [x, y] = pt(i, R + 14);
          return (
            <text key={c.key} x={x} y={y} fill={rgb(c.color, 0.9)} fontSize={7} textAnchor="middle" dominantBaseline="middle">
              {short(c.name.toLowerCase(), 11)}
            </text>
          );
        })}
      </svg>
      <p className="brain-legend">
        <i style={{ background: '#3fd8e8' }} /> leído <i style={{ background: '#ff4f7e' }} /> hoy
      </p>
    </div>
  );
}

/** Notas más pesadas con una marca en el límite de 15 KB (las que lo pasan, en rosa). */
export function HeavyBars({ health, onSelect }: { health: BrainHealth; onSelect: (path: string) => void }) {
  const top = health.biggest.slice(0, 7);
  const max = Math.max(HEAVY_BYTES * 1.35, ...top.map((n) => n.size ?? 0));
  const mark = (HEAVY_BYTES / max) * 100;
  return (
    <div className="brain-panel brain-bars brain-heavy">
      <h4>
        notas más pesadas <span>KB</span>
      </h4>
      {top.length ? (
        top.map((n) => {
          const over = (n.size ?? 0) > HEAVY_BYTES;
          const color = colorOfKey(health.keyOf.get(n.path) ?? '');
          return (
            <button key={n.path} type="button" className="brain-bar" onClick={() => onSelect(n.path)} title={n.path}>
              <span>{short(n.title, 12)}</span>
              <span className="track">
                <span style={{ width: `${((n.size ?? 0) / max) * 100}%`, background: over ? '#ff4f7e' : rgb(color, 0.85) }} />
                <b style={{ left: `${mark}%` }} aria-hidden />
              </span>
              <span className={over ? 'brain-bad' : 'brain-dim'}>{((n.size ?? 0) / 1024).toFixed(1)}</span>
            </button>
          );
        })
      ) : (
        <p className="brain-dim">Reinicia el servidor para ver el tamaño de las notas.</p>
      )}
      <p className="brain-legend">
        <i className="brain-legend-mark" /> límite 15 KB · {health.heavy.length} por encima
      </p>
    </div>
  );
}

// Tendencia de los indicadores: una foto por día guardada en el navegador (últimos 30 días).
const TREND_KEY = 'personal-os.brain-health.v1';
type Snapshot = { orphans: number; broken: number; old: number };
function useTrend(today: Snapshot): Snapshot[] {
  const day = new Date().toISOString().slice(0, 10);
  const [history, setHistory] = useState<Record<string, Snapshot>>(() => {
    try {
      const raw = window.localStorage.getItem(TREND_KEY);
      const data = raw ? (JSON.parse(raw) as unknown) : null;
      return data && typeof data === 'object' ? (data as Record<string, Snapshot>) : {};
    } catch {
      return {};
    }
  });
  const { orphans, broken, old } = today;
  useEffect(() => {
    setHistory((h) => {
      const prev = h[day];
      if (prev && prev.orphans === orphans && prev.broken === broken && prev.old === old) return h;
      const next = Object.fromEntries(Object.entries({ ...h, [day]: { orphans, broken, old } }).sort(([a], [b]) => a.localeCompare(b)).slice(-30));
      try {
        window.localStorage.setItem(TREND_KEY, JSON.stringify(next));
      } catch {
        /* sin almacenamiento: la tendencia solo dura mientras la página está abierta */
      }
      return next;
    });
  }, [day, orphans, broken, old]);
  return Object.entries({ ...history, [day]: today })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, v]) => v);
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const w = 64;
  const h = 14;
  const max = Math.max(1, ...values);
  const pts = (values.length > 1 ? values : [values[0] ?? 0, values[0] ?? 0]).map((v, i, a) => `${(i / (a.length - 1)) * w},${h - 1 - (v / max) * (h - 2)}`);
  return (
    <svg className="brain-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.3} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const STATUS = [
  ['healthy', 'sanas', '#3ee08f'],
  ['orphan', 'huérfanas', '#f5b942'],
  ['broken', 'enlaces rotos', '#ff4f7e'],
  ['heavy', 'pesadas', '#a77bff'],
] as const;

/** Anillo de estado, indicadores repartidos por estructura y la nota más consultada. */
export function HealthPanel({ health, onSelect }: { health: BrainHealth; onSelect: (path: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const total = STATUS.reduce((s, [k]) => s + health.status[k], 0) || 1;
  const C = 2 * Math.PI * 30;
  let offset = 0;
  const trend = useTrend({ orphans: health.orphans.length, broken: health.brokenLinks, old: health.oldRead.length });
  const rows = [
    { id: 'orphans', label: 'huérfanas', color: '#f5b942', value: health.orphans.length, list: health.orphans, trend: trend.map((t) => t.orphans) },
    { id: 'broken', label: 'enlaces rotos', color: '#ff4f7e', value: health.brokenLinks, list: health.withBroken, trend: trend.map((t) => t.broken) },
    { id: 'old', label: 'antiguas leídas', color: '#a77bff', value: health.oldRead.length, list: health.oldRead, trend: trend.map((t) => t.old) },
  ];
  const most = health.mostRead;
  const mostTitle = most ? (health.biggest.find((n) => n.path === most.path)?.title ?? most.path.replace(/^.*\//, '').replace(/\.md$/, '')) : '';
  return (
    <div className="brain-panel brain-health">
      <h4>
        salud del cerebro <em className="on">live</em>
      </h4>
      <div className="brain-ring">
        <svg viewBox="0 0 80 80" role="img" aria-label={`${health.status.healthy} de ${total} notas sanas`}>
          <circle cx={40} cy={40} r={30} fill="none" stroke="#121a24" strokeWidth={9} />
          {STATUS.map(([k, , color]) => {
            const len = (health.status[k] / total) * C;
            const el = <circle key={k} cx={40} cy={40} r={30} fill="none" stroke={color} strokeWidth={9} strokeDasharray={`${len} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 40 40)" />;
            offset += len;
            return el;
          })}
          <text x={40} y={42} textAnchor="middle" fontSize={15} fill="#dfe6ee">
            {Math.round((health.status.healthy / total) * 100)}%
          </text>
          <text x={40} y={53} textAnchor="middle" fontSize={7} fill="#5d6b7d">
            sanas
          </text>
        </svg>
        <ul>
          {STATUS.map(([k, label, color]) => (
            <li key={k}>
              <i style={{ background: color }} /> {label} <b>{health.status[k]}</b>
            </li>
          ))}
        </ul>
      </div>
      {rows.map((r) => {
        return (
          <div key={r.id}>
            <button type="button" className="brain-kv" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} disabled={!r.list.length} title={`Tendencia de los últimos ${r.trend.length} días`}>
              <span>{r.label}</span>
              <Sparkline values={r.trend} color={r.color} />
              <b style={{ color: r.color }}>{r.value}</b>
            </button>
            {open === r.id && (
              <ul className="brain-list">
                {r.list.slice(0, 8).map((n) => (
                  <li key={n.path}>
                    <button type="button" onClick={() => onSelect(n.path)}>
                      {n.path}
                    </button>
                  </li>
                ))}
                {r.list.length > 8 && <li className="brain-dim">y {r.list.length - 8} más</li>}
              </ul>
            )}
          </div>
        );
      })}
      <div className="brain-kv brain-most">
        <span>más consultada</span>
        {most ? (
          <button type="button" onClick={() => onSelect(most.path)}>
            {short(mostTitle, 16)} ×{most.count}
          </button>
        ) : (
          <span className="brain-dim">—</span>
        )}
      </div>
    </div>
  );
}

export function TaskPanel({ title, status, children }: { title: string | null; status: string | null; children: ReactNode }) {
  return (
    <div className="brain-panel brain-task">
      <h4>
        tarea en curso <em className="on">EnCurso.md</em>
      </h4>
      {title ? (
        <>
          <p className="brain-strong">{title}</p>
          {status && <p className="brain-ok">{status}</p>}
        </>
      ) : (
        <p className="brain-dim">Sin tareas en curso.</p>
      )}
      {children}
    </div>
  );
}
