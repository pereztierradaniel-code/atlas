import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Clock3, FileUp, Laptop, MonitorSmartphone, Plus, ShieldCheck, Smartphone } from 'lucide-react';
import { timeEntrySchema } from '@shared/schemas';
import { classifyDay, minutesByKey, minutesPerHour, type Interval } from '@shared/logic/intervals';
import { addDays, dateRangeList, dayRange, formatDuration, zonedParts } from '@shared/time';
import type { TimeEntry } from '@shared/types';
import { api } from '../../lib/api';
import { useInvalidate, useList, useResourceMutations } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { Button, Card, DemoBadge, EmptyState, Field, FormError, Modal, QueryState, SelectField, TextareaField } from '../../components/ui';
import { useToast } from '../../components/Toast';

export function DigitalTimeTab() {
  const prefs = usePrefs();
  const today = prefs.today();
  const weekFrom = addDays(today, -6);
  const [rangeStart] = dayRange(weekFrom, prefs.tz);
  const [, rangeEnd] = dayRange(today, prefs.tz);
  const entries = useList('timeEntries', { from: new Date(rangeStart).toISOString(), to: new Date(rangeEnd).toISOString() });
  const [entryOpen, setEntryOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const stats = useMemo(() => {
    if (!entries.data) return null;
    const now = Date.now();
    const dayR = dayRange(today, prefs.tz);
    const device = entries.data.filter((e) => e.device);
    const todayByDevice = minutesByKey(device, (e) => e.device, dayR, now);
    const todayByApp = [...minutesByKey(device, (e) => `${e.app ?? 'Sin nombre'}|${e.category}`, dayR, now)]
      .map(([k, m]) => ({ app: k.split('|')[0]!, category: k.split('|')[1]!, minutes: m }))
      .sort((a, b) => b.minutes - a.minutes);
    const days = dateRangeList(weekFrom, today).map((d) => dayRange(d, prefs.tz) as Interval);
    const perDay = days.map((r) => classifyDay(entries.data!, r, now));
    const leisureWeek = perDay.reduce((a, d) => a + d.minutes.ocio, 0);
    const workWeek = perDay.reduce((a, d) => a + d.minutes.trabajo, 0);
    const hourly = minutesPerHour(entries.data.filter((e) => e.category === 'ocio'), days, (ms) => zonedParts(new Date(ms), prefs.tz).hour, now);
    return {
      todayByDevice,
      todayByApp,
      leisureAvg: leisureWeek / days.length,
      leisurePct: leisureWeek + workWeek > 0 ? (leisureWeek / (leisureWeek + workWeek)) * 100 : null,
      workPct: leisureWeek + workWeek > 0 ? (workWeek / (leisureWeek + workWeek)) * 100 : null,
      hourly,
      includesDemo: entries.data.some((e) => e.isDemo),
    };
  }, [entries.data, today, weekFrom, prefs.tz]);

  const maxHour = Math.max(1, ...(stats?.hourly ?? [1]));
  const peak = stats ? stats.hourly.indexOf(Math.max(...stats.hourly)) : -1;

  return (
    <QueryState queries={[entries]} lines={6}>
      {() => (
        <div className="grid">
          <Card
            className="col-4"
            title="Uso total hoy"
            icon={<MonitorSmartphone size={18} />}
            accent
            actions={
              <>
                <DemoBadge show={stats!.includesDemo} />
                <Button size="sm" onClick={() => setEntryOpen(true)}>
                  <Plus size={14} aria-hidden /> Registro
                </Button>
              </>
            }
          >
            <div className="stack" style={{ gap: 12 }}>
              <div className="spread">
                <span className="row muted small">
                  <Laptop size={16} aria-hidden /> Ordenador
                </span>
                <strong className="num">{formatDuration(stats!.todayByDevice.get('ordenador') ?? 0)}</strong>
              </div>
              <div className="spread">
                <span className="row muted small">
                  <Smartphone size={16} aria-hidden /> Móvil
                </span>
                <strong className="num">{formatDuration(stats!.todayByDevice.get('movil') ?? 0)}</strong>
              </div>
              <div className="spread" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <span className="small">Total</span>
                <strong className="num">{formatDuration((stats!.todayByDevice.get('ordenador') ?? 0) + (stats!.todayByDevice.get('movil') ?? 0))}</strong>
              </div>
            </div>
          </Card>

          <Card className="col-4" title="Ocio y trabajo (7 días)" icon={<Clock3 size={18} />} tone="cyan">
            <div className="stack" style={{ gap: 12 }}>
              <div className="stat">
                <span className="stat-label">Media semanal de ocio</span>
                <span className="hero-number">{formatDuration(stats!.leisureAvg)}</span>
                <span className="xsmall faint">por día</span>
              </div>
              <div className="split-bar" role="img" aria-label={`Ocio ${prefs.pct(stats!.leisurePct)}, trabajo ${prefs.pct(stats!.workPct)}`}>
                {stats!.leisurePct !== null && <span style={{ width: `${stats!.leisurePct}%`, background: 'var(--series-2)' }} />}
                {stats!.workPct !== null && <span style={{ width: `${stats!.workPct}%`, background: 'var(--series-3)' }} />}
              </div>
              <div className="legend">
                <span className="legend-item">
                  <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--series-2)' }} /> Ocio {prefs.pct(stats!.leisurePct)}
                </span>
                <span className="legend-item">
                  <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--series-3)' }} /> Trabajo {prefs.pct(stats!.workPct)}
                </span>
              </div>
            </div>
          </Card>

          <Card className="col-4" title="Cuándo se concentra el ocio" subtitle="Minutos de ocio por hora, últimos 7 días" icon={<Clock3 size={18} />} tone="cyan">
            {stats!.hourly.some((m) => m > 0) ? (
              <div className="stack" style={{ gap: 6 }}>
                <div className="hour-bars" role="img" aria-label={`Hora con más ocio: ${peak}:00`}>
                  {stats!.hourly.map((m, h) => (
                    <div key={h} style={{ height: `${(m / maxHour) * 100}%`, background: h === peak ? 'var(--series-2)' : 'var(--series-1)' }} title={`${h}:00 · ${formatDuration(m)}`} />
                  ))}
                </div>
                <div className="spread xsmall faint num">
                  <span>0 h</span>
                  <span>6 h</span>
                  <span>12 h</span>
                  <span>18 h</span>
                  <span>23 h</span>
                </div>
                <p className="small">
                  Pico a las <strong>{peak}:00</strong> ({formatDuration(stats!.hourly[peak]!)} en la semana).
                </p>
              </div>
            ) : (
              <EmptyState title="Sin datos de ocio esta semana" />
            )}
          </Card>

          <Card
            className="col-7"
            title="Tiempo diario por aplicación"
            subtitle="Hoy · sin solapes por aplicación"
            icon={<MonitorSmartphone size={18} />}
            actions={
              <Button size="sm" onClick={() => setImportOpen(true)}>
                <FileUp size={14} aria-hidden /> Importar CSV
              </Button>
            }
          >
            {stats!.todayByApp.length ? (
              <ul className="list">
                {stats!.todayByApp.map((a) => {
                  const max = stats!.todayByApp[0]!.minutes;
                  return (
                    <li key={`${a.app}-${a.category}`} className="list-item">
                      <span className="small" style={{ width: 120 }}>
                        {a.app}
                      </span>
                      <div className="grow">
                        <div className="progress">
                          <span style={{ width: `${(a.minutes / max) * 100}%`, background: a.category === 'ocio' ? 'var(--series-2)' : 'var(--series-3)' }} />
                        </div>
                      </div>
                      <span className="xsmall muted" style={{ width: 60 }}>
                        {a.category}
                      </span>
                      <span className="small num" style={{ width: 74, textAlign: 'right' }}>
                        {formatDuration(a.minutes)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title="Sin registros de uso hoy">Añade registros manuales o importa un CSV exportado por un agente local.</EmptyState>
            )}
          </Card>

          <Card className="col-5" title="Origen de los datos y privacidad" icon={<ShieldCheck size={18} />} tone="green">
            <ul className="stack small" style={{ margin: 0, paddingLeft: 18, gap: 6 }}>
              <li>Una aplicación web no puede medir el uso de otros programas ni del móvil. Aquí solo hay datos manuales o importados.</li>
              <li>
                <strong>Windows / macOS:</strong> haría falta un agente local opcional que registre la ventana activa, con tu consentimiento explícito.
              </li>
              <li>
                <strong>Android:</strong> una app complementaria puede leer UsageStatsManager si concedes el permiso de acceso al uso.
              </li>
              <li>
                <strong>iPhone:</strong> Screen Time no permite exportar datos a otras apps; solo registro manual.
              </li>
              <li>Nada se recoge en segundo plano. Detalles en docs/INTEGRACIONES.md.</li>
            </ul>
          </Card>

          <UsageEntryDialog open={entryOpen} onClose={() => setEntryOpen(false)} />
          <UsageImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
        </div>
      )}
    </QueryState>
  );
}

function UsageEntryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = usePrefs();
  const { create } = useResourceMutations('timeEntries');
  const [f, setF] = useState({ date: prefs.today(), start: '20:00', end: '21:00', device: 'movil', app: '', category: 'ocio' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const payload: Partial<TimeEntry> = {
      start: prefs.toIso(f.date, f.start),
      end: prefs.toIso(f.date, f.end),
      category: f.category as TimeEntry['category'],
      device: f.device as TimeEntry['device'],
      app: f.app || null,
      projectId: null,
      taskId: null,
      origin: 'manual',
      note: null,
    };
    const r = timeEntrySchema.safeParse(payload);
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'Datos no válidos');
    try {
      await create.mutateAsync(payload as Record<string, unknown>);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Registrar uso de dispositivo"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={error} />
      <div className="form-grid">
        <Field label="Día" type="date" value={f.date} max={prefs.today()} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <Field label="Aplicación" value={f.app} onChange={(e) => setF({ ...f, app: e.target.value })} placeholder="p. ej. YouTube" />
        <Field label="Inicio" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
        <Field label="Fin" type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
        <SelectField label="Dispositivo" value={f.device} onChange={(e) => setF({ ...f, device: e.target.value })}>
          <option value="movil">Móvil</option>
          <option value="ordenador">Ordenador</option>
        </SelectField>
        <SelectField label="Categoría" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          <option value="ocio">Ocio</option>
          <option value="trabajo">Trabajo</option>
          <option value="otro">Otro</option>
        </SelectField>
      </div>
    </Modal>
  );
}

function UsageImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const [csv, setCsv] = useState('');
  const run = useMutation({
    mutationFn: () => api.post<{ imported: number; errors: { row: number; message: string }[] }>('/time/import-usage', { csv }),
    onSuccess: (r) => {
      invalidate('timeEntries');
      toast.show(`${r.imported} registros importados${r.errors.length ? `, ${r.errors.length} filas con errores` : ''}`, r.errors.length ? 'error' : 'success');
      if (!r.errors.length) {
        setCsv('');
        onClose();
      }
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title="Importar uso de dispositivos (CSV)"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!csv.trim()} loading={run.isPending} onClick={() => run.mutate()}>
            Importar
          </Button>
        </>
      }
    >
      <p className="small muted">
        Columnas obligatorias: <code>inicio, fin, dispositivo, app, categoria</code>. Fechas en ISO 8601 (p. ej. 2026-10-20T21:00:00+02:00); dispositivo: ordenador o movil;
        categoría: ocio, trabajo u otro.
      </p>
      <TextareaField label="Contenido CSV" rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'inicio,fin,dispositivo,app,categoria\n2026-10-20T21:00:00+02:00,2026-10-20T22:00:00+02:00,movil,YouTube,ocio'} />
      <div className="field">
        <label htmlFor="usage-file">O elige un archivo</label>
        <input id="usage-file" type="file" accept=".csv,text/csv" className="input" style={{ paddingTop: 8 }} onChange={async (e) => e.target.files?.[0] && setCsv(await e.target.files[0].text())} />
      </div>
    </Modal>
  );
}
