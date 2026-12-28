// Las 9 tarjetas del Inicio de siempre. Viven aquí (y no en pages/Home.tsx) para que el registro de
// vistas las importe sin crear un import circular con la página del Inicio.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Dumbbell, Flame, FolderKanban, Gamepad2, Landmark, ListChecks, Mail, Moon, Newspaper, Plus } from 'lucide-react';
import { sortTasks } from '@shared/logic/projects';
import { formatDuration } from '@shared/time';
import type { NewsItem, Task } from '@shared/types';
import { useList, useResourceMutations } from '../../lib/data';
import { useActiveProject, useBalance, useDayNutrition, useDayTime, useRoutineForDate, useSleepFor } from '../../lib/derived';
import { usePrefs } from '../../lib/prefs';
import { Badge, Button, Card, Check, DemoBadge, EmptyState, PriorityBadge, ProgressBar, QueryState, Ring } from '../ui';
import { TaskDialog } from '../TaskDialog';
import { EmailDialog } from '../EmailDialog';

export function NewsSummary({ className }: { className: string }) {
  const prefs = usePrefs();
  const news = useList('news', { limit: 60 });
  // Prioridad: datos reales antes que demo; relevancia economica penalizada por antiguedad.
  const top = useMemo(() => {
    const now = Date.now();
    const score = (n: NewsItem) => n.relevance - (n.publishedAt ? Math.max(0, (now - Date.parse(n.publishedAt)) / 86_400_000) * 4 : 40);
    return [...(news.data ?? [])].sort((a, b) => Number(a.isDemo) - Number(b.isDemo) || score(b) - score(a)).slice(0, 3);
  }, [news.data]);
  return (
    <Card
      className={className}
      title="Resumen de noticias"
      subtitle="Prioridad: economía, mercados y política monetaria"
      icon={<Newspaper size={18} />}
      tone="blue"
      accent
      actions={
        <Link to="/actualidad" className="btn" data-variant="ghost" data-size="sm">
          Ver actualidad <ArrowRight size={14} aria-hidden />
        </Link>
      }
    >
      <QueryState queries={[news]}>
        {() =>
          top.length ? (
            <ol className="list">
              {top.map((n) => (
                <li key={n.id} className="list-item" style={{ alignItems: 'flex-start' }}>
                  <span className="dot" style={{ background: n.relevance >= 60 ? 'var(--blue)' : 'var(--text-3)', marginTop: 8 }} aria-hidden />
                  <div className="grow">
                    <p className="truncate list-title" title={n.title}>
                      {n.url ? (
                        <a href={n.url} target="_blank" rel="noopener noreferrer">
                          {n.title}
                        </a>
                      ) : (
                        n.title
                      )}
                    </p>
                    <p className="xsmall faint row-wrap">
                      <span>{n.sourceName}</span>
                      {n.publishedAt && <span>· {prefs.dateShort(prefs.dateOf(n.publishedAt))}</span>}
                      {n.relevanceReasons.slice(0, 2).map((r) => (
                        <Badge key={r}>{r}</Badge>
                      ))}
                      <DemoBadge show={n.isDemo} />
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState title="Sin noticias todavía">
              Sincroniza las fuentes RSS desde <Link to="/actualidad">Actualidad y correo</Link>.
            </EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

export function GmailSummary({ className }: { className: string }) {
  const prefs = usePrefs();
  const emails = useList('emails', { archived: false });
  const [openId, setOpenId] = useState<string | null>(null);
  const top = useMemo(() => {
    const rank = { alta: 0, media: 1, baja: 2 } as const;
    return [...(emails.data ?? [])]
      .sort((a, b) => Number(b.needsReply) - Number(a.needsReply) || rank[a.priority] - rank[b.priority] || b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, 3);
  }, [emails.data]);
  const open = emails.data?.find((e) => e.id === openId) ?? null;
  return (
    <Card
      className={className}
      title="Gmail"
      subtitle="Las tres comunicaciones más importantes"
      icon={<Mail size={18} />}
      tone="blue"
      actions={
        <Link to="/actualidad#correo" className="btn" data-variant="ghost" data-size="sm">
          Bandeja <ArrowRight size={14} aria-hidden />
        </Link>
      }
    >
      <QueryState queries={[emails]}>
        {() =>
          top.length ? (
            <ul className="list">
              {top.map((e) => (
                <li key={e.id} className="list-item">
                  <button type="button" className="list-button" onClick={() => setOpenId(e.id)} aria-label={`Abrir correo de ${e.fromName}: ${e.subject}`}>
                    <div className="grow">
                      <div className="spread">
                        <span className="truncate small" style={{ fontWeight: e.read ? 400 : 600 }}>
                          {e.fromName}
                        </span>
                        <span className="xsmall faint num">{prefs.dateOf(e.receivedAt) === prefs.today() ? prefs.time(e.receivedAt) : prefs.dateShort(prefs.dateOf(e.receivedAt))}</span>
                      </div>
                      <p className="truncate list-title small">{e.subject}</p>
                      <div className="row-wrap" style={{ marginTop: 4 }}>
                        <PriorityBadge priority={e.priority} />
                        {e.needsReply && <Badge tone="violet">Responder</Badge>}
                        <DemoBadge show={e.isDemo} />
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Bandeja al día">No hay correos pendientes. Para traer los nuevos, pide a Claude «sincroniza Gmail».</EmptyState>
          )
        }
      </QueryState>
      <EmailDialog email={open} onClose={() => setOpenId(null)} />
    </Card>
  );
}

export function CaloriesCard({ className, date }: { className: string; date: string }) {
  const prefs = usePrefs();
  const { data, queries } = useDayNutrition(date);
  return (
    <Card className={className} title="Calorías" subtitle={date === prefs.today() ? 'Hoy' : prefs.dateLong(date)} icon={<Flame size={18} />} tone="cyan" actions={<DemoBadge show={data?.includesDemo} />}>
      <QueryState queries={queries}>
        {() => {
          const k = data!.kcal;
          return (
            <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
              <Ring
                value={k.pct}
                label="Calorías consumidas frente al objetivo"
                tone="cyan"
                center={
                  <>
                    <strong>{prefs.number(k.consumed)}</strong>
                    <span>kcal</span>
                  </>
                }
              />
              <div className="stack grow" style={{ gap: 10, minWidth: 140 }}>
                <div className="stat">
                  <span className="stat-label">Objetivo diario</span>
                  <span className="stat-value">{k.goal ? `${prefs.number(k.goal)} kcal` : 'Sin definir'}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">{k.remaining !== null && k.remaining < 0 ? 'Exceso' : 'Restante'}</span>
                  <span className={`stat-value ${k.remaining !== null && k.remaining < 0 ? 'text-orange' : ''}`}>
                    {k.remaining === null ? '—' : `${prefs.number(Math.abs(k.remaining))} kcal`}
                  </span>
                </div>
                <div className="stat">
                  <span className="stat-label">Cumplimiento</span>
                  <span className="stat-value">{prefs.pct(k.pct)}</span>
                </div>
                {!k.goal && (
                  <Link to="/salud/nutricion" className="small">
                    Definir objetivo
                  </Link>
                )}
              </div>
            </div>
          );
        }}
      </QueryState>
    </Card>
  );
}

export function GymCard({ className, date }: { className: string; date: string }) {
  const { data, queries } = useRoutineForDate(date);
  const routineName = data?.routine?.name ?? data?.session?.title;
  return (
    <Card className={className} title="Rutina del gimnasio" icon={<Dumbbell size={18} />} tone="blue" actions={<DemoBadge show={data?.routine?.isDemo} />}>
      <QueryState queries={queries}>
        {() =>
          routineName ? (
            <div className="stack" style={{ justifyContent: 'space-between', flex: 1 }}>
              <div>
                <p className="hero-number" style={{ fontSize: 'var(--fs-xl)' }}>
                  {routineName}
                </p>
                <p className="muted small" style={{ marginTop: 6 }}>
                  {data!.routine ? `${data!.routine.exercises.length} ejercicios programados` : 'Sesión registrada'}
                  {data!.session && ` · ${data!.session.status === 'completada' ? 'completada' : 'en curso'}`}
                </p>
              </div>
              <Link to={`/salud/gimnasio?fecha=${date}`} className="btn" data-variant="primary" style={{ alignSelf: 'flex-start' }}>
                {data!.session ? 'Abrir sesión' : 'Empezar sesión'} <ArrowRight size={16} aria-hidden />
              </Link>
            </div>
          ) : (
            <EmptyState title="Sin rutina programada" icon={<Dumbbell size={22} />}>
              <Link to="/salud/gimnasio">Programa una rutina</Link> o registra una sesión libre.
            </EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

export function SleepCard({ className, date }: { className: string; date: string }) {
  const prefs = usePrefs();
  const { data, queries } = useSleepFor(date);
  return (
    <Card className={className} title="Calidad del sueño" subtitle="Escala 0–100" icon={<Moon size={18} />} tone="violet" actions={data && <DemoBadge show={data.isDemo} />}>
      <QueryState queries={queries}>
        {() =>
          data && data.quality !== null ? (
            <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
              <Ring value={data.quality} label="Calidad del sueño" tone="violet" center={<strong>{data.quality}</strong>} sub="de 100" />
              <div className="stack grow" style={{ gap: 10, minWidth: 120 }}>
                <div className="stat">
                  <span className="stat-label">Duración</span>
                  <span className="stat-value">{formatDuration((Date.parse(data.wakeTime) - Date.parse(data.bedTime)) / 60_000)}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Horario</span>
                  <span className="stat-value small">
                    {prefs.time(data.bedTime)} – {prefs.time(data.wakeTime)}
                  </span>
                </div>
                <span className="xsmall faint">{data.origin === 'device' ? 'Dato de dispositivo' : 'Registro manual'}</span>
              </div>
            </div>
          ) : (
            <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
              <Ring value={null} label="Calidad del sueño" tone="violet" center={<strong>—</strong>} sub="pendiente" />
              <div className="stack grow" style={{ minWidth: 140 }}>
                <p className="small muted">Medición pendiente: no hay registro de sueño para este día.</p>
                <Link to="/salud/sueno" className="btn" data-size="sm" style={{ alignSelf: 'flex-start' }}>
                  <Plus size={14} aria-hidden /> Registrar sueño
                </Link>
              </div>
            </div>
          )
        }
      </QueryState>
    </Card>
  );
}

export function TodayTasks({ className, date }: { className: string; date: string }) {
  const prefs = usePrefs();
  const tasks = useList('tasks', { from: date, to: date });
  const { update } = useResourceMutations('tasks');
  const [dialog, setDialog] = useState<{ task: Task | null } | null>(null);
  const sorted = useMemo(() => sortTasks(tasks.data?.filter((t) => t.status !== 'cancelada') ?? []), [tasks.data]);
  const done = sorted.filter((t) => t.status === 'completada').length;
  return (
    <Card
      className={className}
      title="Tareas de hoy"
      subtitle={sorted.length ? `${done} de ${sorted.length} completadas` : date === prefs.today() ? 'Hoy' : prefs.dateLong(date)}
      icon={<ListChecks size={18} />}
      tone="violet"
      actions={
        <Button size="sm" onClick={() => setDialog({ task: null })}>
          <Plus size={14} aria-hidden /> Nueva
        </Button>
      }
    >
      <QueryState queries={[tasks]}>
        {() =>
          sorted.length ? (
            <ul className="list">
              {sorted.map((t) => {
                const isDone = t.status === 'completada';
                return (
                  <li key={t.id} className="list-item">
                    <Check
                      checked={isDone}
                      label={isDone ? `Marcar "${t.title}" como pendiente` : `Completar "${t.title}"`}
                      onChange={(v) => update.mutate({ id: t.id, data: { status: v ? 'completada' : 'pendiente' } })}
                    />
                    <button type="button" className="list-button" onClick={() => setDialog({ task: t })}>
                      <span className={`grow truncate list-title ${isDone ? 'done-text' : ''}`}>{t.title}</span>
                    </button>
                    {t.dueTime && <span className="xsmall muted num">{t.dueTime}</span>}
                    <PriorityBadge priority={t.priority} />
                    <DemoBadge show={t.isDemo} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState title="Nada programado para este día" action={<Button size="sm" onClick={() => setDialog({ task: null })}>Añadir tarea</Button>} />
          )
        }
      </QueryState>
      <TaskDialog open={dialog !== null} task={dialog?.task ? (tasks.data?.find((x) => x.id === dialog.task!.id) ?? dialog.task) : null} defaultDate={date} onClose={() => setDialog(null)} />
    </Card>
  );
}

export function BalanceCard({ className }: { className: string }) {
  const prefs = usePrefs();
  const { data, queries } = useBalance();
  return (
    <Card className={className} title="Saldo total" icon={<Landmark size={18} />} tone="green">
      <QueryState queries={queries}>
        {() =>
          data!.counted.length ? (
            <div className="stack" style={{ gap: 10 }}>
              <p className="hero-number">{prefs.money(data!.total)}</p>
              <ul className="list small">
                {data!.bySource.synced !== 0 && (
                  <li className="spread">
                    <span className="muted">Sincronizado</span>
                    <span className="num">{prefs.money(data!.bySource.synced)}</span>
                  </li>
                )}
                {data!.bySource.manual !== 0 && (
                  <li className="spread">
                    <span className="muted">Introducido a mano</span>
                    <span className="num">{prefs.money(data!.bySource.manual)}</span>
                  </li>
                )}
                {data!.bySource.demo !== 0 && (
                  <li className="spread">
                    <span className="row" style={{ gap: 6 }}>
                      <span className="muted">Demostración</span> <DemoBadge />
                    </span>
                    <span className="num">{prefs.money(data!.bySource.demo)}</span>
                  </li>
                )}
              </ul>
              {data!.excluded.length > 0 && (
                <p className="xsmall faint">
                  {data!.excluded.length} {data!.excluded.length === 1 ? 'cuenta no sumada' : 'cuentas no sumadas'} para evitar duplicados u otras monedas.
                </p>
              )}
              <p className="xsmall faint">Ninguna cuenta bancaria conectada: no hay saldos sincronizados.</p>
            </div>
          ) : (
            <EmptyState title="Sin cuentas">
              <Link to="/finanzas">Añade una cuenta manual</Link> o importa un CSV.
            </EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

export function ProjectCard({ className }: { className: string }) {
  const { data, queries } = useActiveProject();
  const prefs = usePrefs();
  return (
    <Card className={className} title="Progreso del proyecto" icon={<FolderKanban size={18} />} tone="violet" actions={<DemoBadge show={data?.project?.isDemo} />}>
      <QueryState queries={queries}>
        {() =>
          data!.project ? (
            <div className="stack" style={{ gap: 12 }}>
              <p className="truncate" style={{ fontWeight: 600 }}>
                {data!.project.name}
              </p>
              <div className="spread">
                <span className="hero-number">{prefs.pct(data!.progress)}</span>
                <span className="xsmall muted">
                  {data!.done}/{data!.total} tareas
                </span>
              </div>
              <ProgressBar value={data!.progress} tone="violet" label={`Progreso de ${data!.project.name}`} />
              <p className="xsmall faint">Calculado con los pesos de sus tareas completadas.</p>
              <Link to="/organizacion/proyectos" className="small">
                Ver proyecto
              </Link>
            </div>
          ) : (
            <EmptyState title="Sin proyecto activo">
              <Link to="/organizacion/proyectos">Crea un proyecto</Link>
            </EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

export function LeisureCard({ className, date }: { className: string; date: string }) {
  const prefs = usePrefs();
  const { data, queries } = useDayTime(date);
  return (
    <Card
      className={className}
      title="Tiempo de ocio del día"
      subtitle="Proporción respecto a las 24 horas, sin contar dos veces los solapes"
      icon={<Gamepad2 size={18} />}
      tone="cyan"
      actions={
        <>
          <DemoBadge show={data?.includesDemo} />
        </>
      }
    >
      <QueryState queries={queries}>
        {() => {
          const d = data!;
          const pct = (m: number) => (m / d.dayMinutes) * 100;
          const segments = [
            { key: 'ocio', label: 'Ocio', minutes: d.minutes.ocio, color: 'var(--series-2)' },
            { key: 'trabajo', label: 'Trabajo', minutes: d.minutes.trabajo, color: 'var(--series-3)' },
            { key: 'otro', label: 'Otro registrado', minutes: d.minutes.otro, color: 'var(--series-1)' },
          ];
          return (
            <div className="grid" style={{ alignItems: 'center' }}>
              <div className="col-4 row" style={{ gap: 20 }}>
                <Ring value={pct(d.minutes.ocio)} tone="cyan" label="Ocio respecto a 24 horas" center={<strong>{prefs.pct(pct(d.minutes.ocio))}</strong>} sub="del día" />
                <div className="stat">
                  <span className="stat-label">Ocio registrado</span>
                  <span className="stat-value">{formatDuration(d.minutes.ocio)}</span>
                </div>
              </div>
              <div className="col-8 stack">
                <div className="split-bar" role="img" aria-label={segments.map((s) => `${s.label} ${formatDuration(s.minutes)}`).join(', ') + `, sin clasificar ${formatDuration(d.unclassifiedMinutes)}`}>
                  {segments.map((s) => s.minutes > 0 && <span key={s.key} style={{ width: `${pct(s.minutes)}%`, background: s.color }} />)}
                </div>
                <div className="mini-stats">
                  <div className="stat">
                    <span className="stat-label legend-item">
                      <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--series-2)' }} /> Ocio
                    </span>
                    <span className="stat-value">{formatDuration(d.minutes.ocio)}</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label legend-item">
                      <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--series-3)' }} /> Trabajo
                    </span>
                    <span className="stat-value">{d.minutes.trabajo ? formatDuration(d.minutes.trabajo) : '—'}</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label legend-item">
                      <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--surface-3)', outline: '1px solid var(--border-strong)' }} /> Sin clasificar
                    </span>
                    <span className="stat-value">{formatDuration(d.unclassifiedMinutes)}</span>
                  </div>
                </div>
                {d.minutes.otro > 0 && <p className="xsmall faint">Además, {formatDuration(d.minutes.otro)} registrados como "otro".</p>}
              </div>
            </div>
          );
        }}
      </QueryState>
    </Card>
  );
}
