import { esMovil } from '../lib/movil';
import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Archive, ExternalLink, FileText, Mail, MessageSquareText, Newspaper, PlayCircle, RefreshCw, Sparkles, Star } from 'lucide-react';
import type { NewsBriefing, SyncRun, Video } from '@shared/types';
import type { FeaturedVideo } from '@shared/logic/youtube';
import { economicRelevance } from '@shared/logic/news';
import { api } from '../lib/api';
import { useInvalidate, useLastSync, useList, useMeta } from '../lib/data';
import { usePrefs } from '../lib/prefs';
import { Badge, Button, Card, DemoBadge, EmptyState, PriorityBadge, QueryState, Segmented, SourceBadge } from '../components/ui';
import { EmailDialog, useEmailActions } from '../components/EmailDialog';
import { useToast } from '../components/Toast';

export function NewsPage() {
  return (
    <>
      {/* Rediseño: primero lo que te escriben; después, lo que pasa fuera (DISENO §5.6). */}
      <h2 className="section-title" id="correo">
        <Mail size={18} color="var(--ac-tx)" aria-hidden /> Correo
      </h2>
      <EmailArea />
      <h2 className="section-title" style={{ marginTop: 8 }}>
        <Newspaper size={18} color="var(--ac-tx)" aria-hidden /> Actualidad
      </h2>
      <BriefingCard className="" />
      <NewsList className="" />
      <div className="grid">
        <XPosts className="col-7" />
        <VideoCard className="col-5" />
      </div>
    </>
  );
}

function useSync(path: string, resource: string, label: string) {
  const invalidate = useInvalidate();
  const toast = useToast();
  return useMutation({
    mutationFn: () => api.post<SyncRun>(path),
    onSuccess: (run) => {
      invalidate(resource, 'integrations');
      if (run.status === 'error') toast.show(`${label}: ${run.message ?? 'error'}`, 'error');
      else toast.show(`${label}: ${run.itemsAdded} nuevos${run.message ? ` (avisos: ${run.message})` : ''}`, 'success');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
}

function BriefingCard({ className }: { className: string }) {
  const prefs = usePrefs();
  const meta = useMeta();
  const briefings = useList('briefings', { limit: 1 });
  const invalidate = useInvalidate();
  const toast = useToast();
  const generate = useMutation({
    mutationFn: () => api.post<NewsBriefing>('/news/briefing'),
    onSuccess: () => invalidate('briefings'),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const b = briefings.data?.[0];
  const [open, setOpen] = useState(false);
  return (
    <Card
      className={className}
      title="El día en breve"
      subtitle="Hechos, interpretaciones y posibles consecuencias, por separado"
      icon={<FileText size={18} />}
      accent
      actions={
        <>
          <DemoBadge show={b?.isDemo} />
          <Button size="sm" onClick={() => generate.mutate()} loading={generate.isPending} disabled={!meta.data?.aiEnabled} title={meta.data?.aiEnabled ? 'Genera un resumen a partir de las noticias reales sincronizadas' : 'Requiere un proveedor de IA (ver Ajustes > Integraciones)'}>
            <Sparkles size={14} aria-hidden /> Generar con IA
          </Button>
        </>
      }
    >
      <QueryState queries={[briefings]}>
        {() =>
          b ? (
            <div className="stack">
              <p className="xsmall faint">
                {prefs.dateLong(b.date)} · {b.generatedBy === 'ai' ? 'Generado por IA a partir de las fuentes sincronizadas; revísalo.' : b.generatedBy === 'demo' ? 'Texto de ejemplo.' : 'Extracto.'}
              </p>
              <p className="briefing-lead">{[b.facts[0], b.interpretations[0]].filter(Boolean).join(' ')}</p>
              <div id="briefing-mas" className="stack" hidden={!open}>
                <BriefingSection title="Hechos confirmados" items={b.facts} tone="var(--n4)" />
                <BriefingSection title="Interpretaciones" items={b.interpretations} tone="var(--ac-tx)" />
                <BriefingSection title="Posibles consecuencias económicas" items={b.consequences} tone="var(--ta)" note="No son predicciones." />
              </div>
              <Button size="sm" variant="ghost" aria-expanded={open} aria-controls="briefing-mas" onClick={() => setOpen((o) => !o)} style={{ alignSelf: 'flex-start' }}>
                {open ? 'Leer menos' : 'Leer todo'}
              </Button>
            </div>
          ) : (
            <EmptyState title="Sin resumen">
              {meta.data?.aiEnabled ? 'Sincroniza noticias y genera el resumen.' : 'El resumen automático requiere un proveedor de IA. Las noticias sincronizadas se muestran abajo con su fuente.'}
            </EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

function BriefingSection({ title, items, tone, note }: { title: string; items: string[]; tone: string; note?: string }) {
  if (!items.length) return null;
  return (
    <div className="stack" style={{ gap: 6, borderLeft: `3px solid ${tone}`, paddingLeft: 12 }}>
      <h3 className="small" style={{ fontWeight: 600 }}>
        {title} {note && <span className="faint xsmall">· {note}</span>}
      </h3>
      <ul className="stack small" style={{ gap: 4, margin: 0, paddingLeft: 18 }}>
        {items.map((it, i) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    </div>
  );
}

function NewsList({ className }: { className: string }) {
  const prefs = usePrefs();
  const news = useList('news', { limit: 30 });
  const sync = useSync('/news/sync', 'news', 'Noticias');
  const [filter, setFilter] = useState<'relevantes' | 'todas'>('relevantes');
  const [all, setAll] = useState(false);
  const filtered = useMemo(() => (news.data ?? []).filter((n) => filter === 'todas' || n.relevance >= 20), [news.data, filter]);
  const shown = all ? filtered : filtered.slice(0, 6);
  return (
    <Card
      className={className}
      title="Seis noticias para ti"
      subtitle="Clasificadas por relevancia económica, con el motivo a la vista"
      icon={<Newspaper size={18} />}
      actions={
        <>
          <Segmented label="Filtro de noticias" value={filter} onChange={setFilter} options={[{ key: 'relevantes', label: 'Económicas' }, { key: 'todas', label: 'Todas' }]} />
          <Button size="sm" onClick={() => sync.mutate()} loading={sync.isPending} title="Descarga los feeds RSS configurados (BCE y Reserva Federal por defecto)">
            <RefreshCw size={14} aria-hidden /> Sincronizar ahora
          </Button>
        </>
      }
    >
      <QueryState queries={[news]}>
        {() =>
          shown.length ? (
            <>
            <ul className="news-grid">
              {shown.map((n, i) => (
                <li key={n.id} className={i === 0 ? 'news-item news-lead' : 'news-item'}>
                  <div className="grow stack" style={{ gap: 4 }}>
                    <p className="list-title">
                      {n.url ? (
                        <a href={n.url} target="_blank" rel="noopener noreferrer">
                          {n.title} <ExternalLink size={12} aria-label="(abre en una pestaña nueva)" />
                        </a>
                      ) : (
                        n.title
                      )}
                    </p>
                    <p className="xsmall faint row-wrap">
                      <strong className="muted">{n.sourceName}</strong>
                      {n.publishedAt && (
                        <time dateTime={n.publishedAt}>
                          · {prefs.dateShort(prefs.dateOf(n.publishedAt))} {prefs.time(n.publishedAt)}
                        </time>
                      )}
                      <DemoBadge show={n.isDemo} />
                    </p>
                    {n.summary && <p className="small muted">{n.summary}</p>}
                    {n.relevanceReasons.length > 0 && (
                      <p className="xsmall row-wrap">
                        <span className="faint">Relevancia económica:</span>
                        {n.relevanceReasons.map((r) => (
                          <Badge key={r} tone="blue">
                            {r}
                          </Badge>
                        ))}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {filtered.length > 6 && (
              <Button size="sm" variant="ghost" onClick={() => setAll((a) => !a)} style={{ alignSelf: 'flex-start' }}>
                {all ? 'Ver solo seis' : `Ver las ${filtered.length}`}
              </Button>
            )}
            </>
          ) : (
            <EmptyState title="Sin noticias" action={<Button size="sm" onClick={() => sync.mutate()}>Sincronizar ahora</Button>}>
              Las noticias reales proceden de feeds RSS públicos; nada se inventa.
            </EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

function VideoCard({ className }: { className: string }) {
  const prefs = usePrefs();
  const videos = useList('videos', { limit: 3 });
  // Destacado: video corto con impacto economico o, si no hay, el directo (lo elige el servidor al actualizar).
  const featured = useQuery({ queryKey: ['videos', 'featured'], queryFn: () => api.get<(FeaturedVideo & { video: Video }) | null>('/videos/featured') });
  const sync = useSync('/videos/sync', 'videos', 'YouTube');
  const f = featured.data ?? null;
  const v = f?.video ?? videos.data?.[0];
  return (
    <Card
      className={className}
      title="Vídeo destacado (YouTube)"
      icon={<PlayCircle size={18} />}
      tone="red"
      actions={
        <Button size="sm" onClick={() => sync.mutate()} loading={sync.isPending} title="Lee los canales de YOUTUBE_CHANNEL_IDS y elige el vídeo destacado">
          <RefreshCw size={14} aria-hidden /> Actualizar
        </Button>
      }
    >
      <QueryState queries={[videos, featured]}>
        {() =>
          v ? (
            <div className="stack">
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <a className="thumb" href={v.url} target="_blank" rel="noopener noreferrer" aria-label={`Ver en YouTube: ${v.title}`}>
                  <PlayCircle size={28} aria-hidden />
                  {v.thumbnailUrl && <img key={v.thumbnailUrl} src={v.thumbnailUrl} alt="" loading="lazy" onError={(e) => e.currentTarget.remove()} />}
                </a>
                <div className="grow stack" style={{ gap: 4 }}>
                  <a href={v.url} target="_blank" rel="noopener noreferrer" className="list-title">
                    {v.title}
                  </a>
                  <p className="xsmall faint row-wrap">
                    {v.liveStatus === 'live' && <Badge tone="red">EN DIRECTO</Badge>}
                    {v.liveStatus !== 'live' && v.durationSec ? <Badge>{Math.max(1, Math.round(v.durationSec / 60))} min</Badge> : null}
                    {v.channel} {v.publishedAt && `· ${prefs.dateShort(prefs.dateOf(v.publishedAt))} ${prefs.time(v.publishedAt)}`} <DemoBadge show={v.isDemo} />
                  </p>
                </div>
              </div>
              <p className="xsmall faint">
                {f
                  ? `${f.reason}${f.by === 'ia' ? ' (elegido por la IA' : f.by === 'palabras' ? ' (elegido por palabras clave' : ' ('}${f.by ? ', ' : ''}${prefs.time(f.pickedAt)})`
                  : 'Pulsa Actualizar para elegir el vídeo destacado. Ahora se muestra el más reciente.'}
              </p>
            </div>
          ) : (
            <EmptyState title="Sin vídeos">Indica los canales en YOUTUBE_CHANNEL_IDS (.env) y pulsa Actualizar.</EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

function XPosts({ className }: { className: string }) {
  const movil = esMovil(window);
  const [todosX, setTodosX] = useState(false);
  const prefs = usePrefs();
  const posts = useList('posts', { limit: 20 });
  const sync = useSync('/posts/sync', 'posts', 'X');
  return (
    <Card
      className={className}
      title="Publicaciones de X"
      icon={<MessageSquareText size={18} />}
      tone="blue"
      subtitle="Cuentas de X_ACCOUNTS vía agent-reach · se actualiza al abrir la app"
      actions={
        <Button size="sm" onClick={() => sync.mutate()} loading={sync.isPending} title="Lee las últimas publicaciones (como mucho cada 30 s)">
          <RefreshCw size={14} aria-hidden /> Actualizar
        </Button>
      }
    >
      <QueryState queries={[posts]}>
        {() =>
          posts.data!.length ? (
            <>
            <ul className="list lista-larga">
              {(movil && !todosX ? posts.data!.slice(0, 5) : posts.data!).map((p) => {
                const rel = economicRelevance(p.text);
                return (
                  <li key={p.id} className="list-item" style={{ alignItems: 'flex-start' }}>
                    <div className="grow stack" style={{ gap: 4 }}>
                      <p className="small row-wrap">
                        <strong>{p.author}</strong> <span className="faint">{p.handle}</span>
                        <span className="faint xsmall">· {prefs.dateShort(prefs.dateOf(p.publishedAt))} {prefs.time(p.publishedAt)}</span>
                        {rel.reasons.slice(0, 2).map((r) => (
                          <Badge key={r} tone="orange">{r}</Badge>
                        ))}
                        <DemoBadge show={p.isDemo} />
                      </p>
                      <p className="small" style={{ whiteSpace: 'pre-line' }}>{p.text}</p>
                      {p.url && (
                        <a href={p.url} target="_blank" rel="noopener noreferrer" className="xsmall">
                          Ver en X <ExternalLink size={11} aria-hidden />
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {movil && !todosX && posts.data!.length > 5 && (
              <Button size="sm" variant="ghost" onClick={() => setTodosX(true)}>
                Ver las {posts.data!.length}
              </Button>
            )}
            </>
          ) : (
            <EmptyState title="Sin publicaciones">Configura X_ACCOUNTS, TWITTER_AUTH_TOKEN y TWITTER_CT0 en .env y pulsa Actualizar.</EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

/** Recorta la lista a la altura de sus 6 primeros elementos; el resto se ve con la barra lateral. */
function seisALaVista(ul: HTMLUListElement | null) {
  if (!ul) return;
  const ajustar = () => {
    const sexto = ul.children[5] as HTMLElement | undefined;
    const primero = ul.children[0] as HTMLElement | undefined;
    ul.style.maxHeight = ul.children.length > 6 && sexto && primero ? `${sexto.offsetTop + sexto.offsetHeight - primero.offsetTop}px` : '';
  };
  const ro = new ResizeObserver(ajustar);
  ro.observe(ul);
  // Cambiar de vista o sincronizar altera los hijos sin cambiar el ancho de la lista.
  const mo = new MutationObserver(() => {
    for (const li of ul.children) ro.observe(li);
    ajustar();
  });
  mo.observe(ul, { childList: true });
  for (const li of ul.children) ro.observe(li);
  ajustar();
  return () => {
    ro.disconnect();
    mo.disconnect();
  };
}

function EmailArea() {
  const movil = esMovil(window);
  const [todos, setTodos] = useState(false);
  const prefs = usePrefs();
  const [view, setView] = useState<'importantes' | 'responder' | 'archivados'>('importantes');
  const gmailSync = useLastSync('gmail');
  const emails = useList('emails');
  const drafts = useList('drafts');
  const actions = useEmailActions();
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useMemo(() => {
    const all = emails.data ?? [];
    if (view === 'archivados') return all.filter((e) => e.archived);
    const live = all.filter((e) => !e.archived);
    if (view === 'responder') return live.filter((e) => e.needsReply);
    return live.filter((e) => e.priority !== 'baja' || e.starred || e.needsReply);
  }, [emails.data, view]);
  const draftFor = (id: string) => drafts.data?.find((d) => d.emailId === id);
  const open = emails.data?.find((e) => e.id === openId) ?? null;

  return (
    <Card
      title="Bandeja"
      subtitle={gmailSync.lastSync ? `Sincronizado desde Gmail ${prefs.relative(gmailSync.lastSync)} · los marcados Demo son de ejemplo` : 'Gmail aún no se ha sincronizado: pide a Claude «sincroniza Gmail»'}
      icon={<Mail size={18} />}
      actions={
        <Segmented
          label="Vista de correo"
          value={view}
          onChange={setView}
          options={[
            { key: 'importantes', label: 'Importantes' },
            { key: 'responder', label: 'Pendientes de respuesta' },
            { key: 'archivados', label: 'Archivados' },
          ]}
        />
      }
    >
      <QueryState queries={[emails, drafts]}>
        {() =>
          list.length ? (
            <>
            <ul className="list lista-seis" ref={seisALaVista} tabIndex={0} aria-label={`Correos: ${list.length}, 6 a la vista`}>
              {(movil && !todos ? list.slice(0, 6) : list).map((e) => {
                const d = draftFor(e.id);
                return (
                  <li key={e.id} className="list-item" style={{ alignItems: 'flex-start' }}>
                    <div className="grow stack" style={{ gap: 6 }}>
                      <div className="spread" style={{ alignItems: 'flex-start' }}>
                        <button type="button" className="list-button" onClick={() => setOpenId(e.id)}>
                          <div className="grow">
                            <p className="small row-wrap">
                              <strong style={{ fontWeight: e.read ? 500 : 700 }}>{e.fromName}</strong>
                              {e.fromName !== e.fromAddress && <span className="faint xsmall">{e.fromAddress}</span>}
                            </p>
                            <p className="list-title">{e.subject}</p>
                          </div>
                        </button>
                        <span className="xsmall faint num" style={{ whiteSpace: 'nowrap' }}>
                          {prefs.relative(e.receivedAt)}
                        </span>
                      </div>
                      <p className="small muted">
                        <span className="faint">{e.summary ? 'Resumen: ' : 'Extracto: '}</span>
                        {e.summary ?? (e.snippet || 'sin texto de vista previa')}
                      </p>
                      {e.needsReply && (
                        <p className="small" style={{ borderLeft: '3px solid var(--violet)', paddingLeft: 10 }}>
                          <span className="faint">Respuesta sugerida: </span>
                          {d ? `${d.body.slice(0, 140)}${d.body.length > 140 ? '…' : ''}` : 'sin borrador todavía'}
                        </p>
                      )}
                      <div className="row-wrap">
                        <PriorityBadge priority={e.priority} />
                        {e.needsReply && <Badge tone="violet">Necesita respuesta</Badge>}
                        <SourceBadge source={e.source} />
                        <DemoBadge show={e.isDemo} />
                        <span className="grow" />
                        <Button size="sm" variant="ghost" onClick={() => setOpenId(e.id)}>
                          Abrir
                        </Button>
                        {e.needsReply && (
                          <Button size="sm" onClick={() => setOpenId(e.id)}>
                            Preparar respuesta
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" icon aria-label={e.starred ? 'Quitar marca' : 'Marcar'} aria-pressed={e.starred} onClick={() => actions.mutate({ id: e.id, patch: { starred: !e.starred } })}>
                          <Star size={15} fill={e.starred ? 'var(--orange)' : 'none'} color={e.starred ? 'var(--orange)' : 'currentColor'} />
                        </Button>
                        <Button size="sm" variant="ghost" icon aria-label={e.archived ? 'Desarchivar' : 'Archivar'} onClick={() => actions.mutate({ id: e.id, patch: { archived: !e.archived } })}>
                          <Archive size={15} />
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            {movil && !todos && list.length > 6 && (
              <Button size="sm" variant="ghost" onClick={() => setTodos(true)}>
                Ver los {list.length}
              </Button>
            )}
            </>
          ) : (
            <EmptyState title={view === 'responder' ? 'Nada pendiente de respuesta' : view === 'archivados' ? 'Sin correos archivados' : 'Sin correos importantes'} />
          )
        }
      </QueryState>
      <EmailDialog email={open} onClose={() => setOpenId(null)} />
    </Card>
  );
}
