import { useState } from 'react';
import { BedDouble, Moon, Smartphone, Trash2 } from 'lucide-react';
import { sleepLogSchema } from '@shared/schemas';
import { addDays, formatDuration } from '@shared/time';
import { ApiError } from '../../lib/api';
import { useList, useResourceMutations } from '../../lib/data';
import { usePrefs } from '../../lib/prefs';
import { Button, Card, EmptyState, Field, FormError, OriginBadge, QueryState, Ring, SelectField } from '../../components/ui';
import { useToast } from '../../components/Toast';

export function SleepTab() {
  const prefs = usePrefs();
  const date = prefs.selectedDate;
  const logs = useList('sleep', { from: addDays(date, -13), to: date });
  const { create, remove } = useResourceMutations('sleep');
  const toast = useToast();
  const [form, setForm] = useState({ date, bed: '23:30', wake: '07:30', quality: '', origin: 'manual' });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = async () => {
    // La hora de acostarse se interpreta en la noche anterior si es posterior a la de despertar.
    const bedDay = form.bed > form.wake ? addDays(form.date, -1) : form.date;
    const payload = {
      date: form.date,
      bedTime: prefs.toIso(bedDay, form.bed),
      wakeTime: prefs.toIso(form.date, form.wake),
      quality: form.quality === '' ? null : Number(form.quality),
      origin: form.origin,
      note: null,
    };
    const r = sleepLogSchema.safeParse(payload);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    if (logs.data?.some((l) => l.date === form.date)) return setErrors({ _: 'Ya hay un registro para ese día. Elimínalo antes de crear otro.' });
    try {
      await create.mutateAsync(payload);
      setErrors({});
      toast.show('Sueño registrado', 'success');
    } catch (e) {
      setErrors(e instanceof ApiError ? { ...e.fields, _: e.message } : { _: (e as Error).message });
    }
  };

  const current = logs.data?.find((l) => l.date === date);
  const duration = (l: { bedTime: string; wakeTime: string }) => (Date.parse(l.wakeTime) - Date.parse(l.bedTime)) / 60_000;

  return (
    <div className="grid">
      <Card className="col-4" title="Última noche" subtitle={prefs.dateLong(date)} icon={<Moon size={18} />} tone="violet" accent>
        <QueryState queries={[logs]}>
          {() =>
            current ? (
              <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
                <Ring value={current.quality} label="Calidad del sueño" tone="violet" center={<strong>{current.quality ?? '—'}</strong>} sub={current.quality === null ? 'sin calidad' : 'de 100'} />
                <div className="stack" style={{ gap: 8 }}>
                  <div className="stat">
                    <span className="stat-label">Duración</span>
                    <span className="stat-value">{formatDuration(duration(current))}</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">Horario</span>
                    <span className="stat-value small">
                      {prefs.time(current.bedTime)} – {prefs.time(current.wakeTime)}
                    </span>
                  </div>
                  <OriginBadge origin={current.origin} isDemo={current.isDemo} />
                </div>
              </div>
            ) : (
              <EmptyState title="Medición pendiente" icon={<Moon size={22} />}>
                No hay registro para este día. Añádelo con el formulario.
              </EmptyState>
            )
          }
        </QueryState>
      </Card>

      <Card className="col-8" title="Registrar sueño" subtitle="Duración, horarios y calidad percibida (0–100)" icon={<BedDouble size={18} />} tone="violet">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <FormError message={errors._} />
          <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
            <Field label="Día (al despertar)" type="date" value={form.date} max={prefs.today()} error={errors.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            <Field label="Me acosté" type="time" value={form.bed} error={errors.bedTime} onChange={(e) => setForm({ ...form, bed: e.target.value })} />
            <Field label="Me desperté" type="time" value={form.wake} error={errors.wakeTime} onChange={(e) => setForm({ ...form, wake: e.target.value })} />
            <Field label="Calidad (0–100)" type="number" min={0} max={100} value={form.quality} error={errors.quality} onChange={(e) => setForm({ ...form, quality: e.target.value })} hint="Opcional" />
            <SelectField label="Origen" value={form.origin} onChange={(e) => setForm({ ...form, origin: e.target.value })}>
              <option value="manual">Registro manual</option>
              <option value="device">Leído de un dispositivo</option>
            </SelectField>
          </div>
          <div className="spread">
            <p className="xsmall faint row" style={{ gap: 6 }}>
              <Smartphone size={13} aria-hidden /> La importación automática desde Health Connect o Apple Salud requiere una app complementaria (pendiente).
            </p>
            <Button type="submit" variant="primary" loading={create.isPending}>
              Guardar
            </Button>
          </div>
        </form>
      </Card>

      <Card className="col-12" title="Últimas dos semanas" icon={<Moon size={18} />}>
        <QueryState queries={[logs]}>
          {() =>
            logs.data!.length ? (
              <div className="table-wrap tarjetas">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Día</th>
                      <th>Acostarse</th>
                      <th>Despertar</th>
                      <th className="num">Duración</th>
                      <th className="num">Calidad</th>
                      <th>Origen</th>
                      <th>
                        <span className="sr-only">Acciones</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.data!.map((l) => (
                      <tr key={l.id}>
                        <td data-label="Día">{prefs.dateShort(l.date)}</td>
                        <td className="num" data-label="Acostarse">{prefs.time(l.bedTime)}</td>
                        <td className="num" data-label="Despertar">{prefs.time(l.wakeTime)}</td>
                        <td className="num" data-label="Duración">{formatDuration(duration(l))}</td>
                        <td className="num" data-label="Calidad">{l.quality ?? '—'}</td>
                        <td>
                          <OriginBadge origin={l.origin} isDemo={l.isDemo} />
                        </td>
                        <td>
                          <Button size="sm" variant="ghost" icon aria-label={`Eliminar registro del ${prefs.dateShort(l.date)}`} onClick={() => window.confirm('¿Eliminar este registro?') && remove.mutate(l.id)}>
                            <Trash2 size={14} />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="Aún no hay registros de sueño">Empieza registrando la noche de hoy.</EmptyState>
            )
          }
        </QueryState>
      </Card>
    </div>
  );
}
