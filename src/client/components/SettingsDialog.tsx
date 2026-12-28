import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { settingsSchema } from '@shared/schemas';
import type { IntegrationInfo, Settings } from '@shared/types';
import { api, ApiError } from '../lib/api';
import { useIntegrations, useSettings } from '../lib/data';
import { Badge, Button, Field, FormError, Modal, SelectField, Tabs } from './ui';
import { useToast } from './Toast';
import { SecuritySettings } from './SecuritySettings';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'MXN', 'ARS', 'COP', 'CLP'];
const LOCALES = [
  ['es-ES', 'Español (España)'],
  ['es-MX', 'Español (México)'],
  ['es-AR', 'Español (Argentina)'],
  ['es-US', 'Español (EE. UU.)'],
];

function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['Europe/Madrid', 'Atlantic/Canary', 'America/Mexico_City', 'America/Bogota', 'America/Argentina/Buenos_Aires', 'UTC'];
  }
}

export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'general' | 'seguridad' | 'datos' | 'integraciones'>('general');
  return (
    <Modal open={open} onClose={onClose} title="Ajustes" wide>
      <Tabs
        label="Secciones de ajustes"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'general', label: 'General' },
          { key: 'seguridad', label: 'Seguridad' },
          { key: 'datos', label: 'Datos' },
          { key: 'integraciones', label: 'Integraciones' },
        ]}
      />
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'general' && <GeneralSettings onSaved={onClose} />}
        {tab === 'seguridad' && <SecuritySettings />}
        {tab === 'datos' && <DataSettings />}
        {tab === 'integraciones' && <IntegrationsList />}
      </div>
    </Modal>
  );
}

function GeneralSettings({ onSaved }: { onSaved: () => void }) {
  const { data } = useSettings();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Settings | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useMutation({
    mutationFn: (s: Settings) => api.put<Settings>('/settings', s),
    onSuccess: (s) => {
      qc.setQueryData(['settings'], s);
      toast.show('Ajustes guardados', 'success');
      onSaved();
    },
    onError: (e: Error) => setErrors(e instanceof ApiError ? { ...e.fields, _: e.message } : { _: e.message }),
  });
  if (!form) return null;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setForm({ ...form, [k]: v });
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <form
      className="stack"
      style={{ marginTop: 16 }}
      onSubmit={(e) => {
        e.preventDefault();
        const r = settingsSchema.safeParse(form);
        if (!r.success) {
          setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
          return;
        }
        setErrors({});
        save.mutate(r.data as Settings);
      }}
    >
      <FormError message={errors._} />
      <div className="form-grid">
        <Field label="Nombre" value={form.userName} onChange={(e) => set('userName', e.target.value)} error={errors.userName} autoComplete="given-name" />
        <SelectField label="Moneda" value={form.currency} onChange={(e) => set('currency', e.target.value)} error={errors.currency}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </SelectField>
        <SelectField
          label="Zona horaria"
          value={form.timeZone ?? ''}
          onChange={(e) => set('timeZone', e.target.value || null)}
          error={errors.timeZone}
          hint={form.timeZone ? undefined : `Sin configurar: se usa la del navegador (${detected}).`}
        >
          <option value="">Usar la del navegador ({detected})</option>
          {timeZones().map((z) => (
            <option key={z}>{z}</option>
          ))}
        </SelectField>
        <SelectField label="Idioma y formato" value={form.locale} onChange={(e) => set('locale', e.target.value)}>
          {LOCALES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SelectField>
        <Field
          className="full"
          label="Ubicación (opcional)"
          value={form.location ?? ''}
          onChange={(e) => set('location', e.target.value || null)}
          placeholder="Solo si quieres indicarla"
          hint="No se detecta ni se envía a ningún servicio."
        />
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Guardar
        </Button>
      </div>
    </form>
  );
}

function DataSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const reset = useMutation({
    mutationFn: () => api.post('/demo/reset'),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast.show('Datos de demostración restablecidos', 'success');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const clear = useMutation({
    mutationFn: () => api.del('/demo'),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast.show('Datos de demostración eliminados', 'success');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <p className="muted small">
        Los datos se guardan en una base de datos SQLite local (<code>data/personal-os.db</code>). Los datos de demostración llevan la marca <em>Demo</em> y se
        pueden borrar o restablecer sin afectar a tus datos reales. Los alimentos y ejercicios de ejemplo que uses en registros reales pasan a ser tuyos.
      </p>
      <div className="row-wrap">
        <Button loading={reset.isPending} onClick={() => window.confirm('¿Restablecer los datos de demostración? Tus datos reales no se tocan.') && reset.mutate()}>
          Restablecer datos demo
        </Button>
        <Button variant="danger" loading={clear.isPending} onClick={() => window.confirm('¿Borrar todos los datos de demostración?') && clear.mutate()}>
          Borrar datos demo
        </Button>
      </div>
      <BackupSettings />
    </div>
  );
}

interface BackupStatus {
  last: { file: string; size: number; createdAt: string; reason: 'auto' | 'manual'; mirrors: { dir: string; ok: boolean; error: string | null }[] } | null;
  lastError: { at: string; message: string } | null;
  dir: string;
  mirrors: string[];
  keep: number;
  files: { name: string; size: number; createdAt: string }[];
}

const fmtSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fmtDate = (iso: string) => new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

function BackupSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ['backups'], queryFn: () => api.get<BackupStatus>('/backups') });
  const now = useMutation({
    mutationFn: () => api.post('/backups'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['backups'] });
      toast.show('Copia de seguridad creada', 'success');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const s = status.data;
  const failedMirrors = s?.last?.mirrors.filter((m) => !m.ok) ?? [];
  return (
    <div className="stack" style={{ gap: 10, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
      <div className="spread">
        <h3 className="small" style={{ fontWeight: 600 }}>
          Copias de seguridad
        </h3>
        <Button size="sm" onClick={() => now.mutate()} loading={now.isPending}>
          Hacer copia ahora
        </Button>
      </div>
      {s && (
        <>
          <p className="small">
            {s.last ? (
              <>
                Última copia: <strong>{fmtDate(s.last.createdAt)}</strong> ({s.last.reason === 'auto' ? 'automática' : 'manual'}, {fmtSize(s.last.size)}).
              </>
            ) : (
              'Todavía no hay ninguna copia.'
            )}
          </p>
          {s.lastError && <p className="xsmall text-red">Último error ({fmtDate(s.lastError.at)}): {s.lastError.message}</p>}
          {failedMirrors.map((m) => (
            <p key={m.dir} className="xsmall text-orange">
              No se pudo copiar a {m.dir}: {m.error}
            </p>
          ))}
          <p className="xsmall muted">
            Se hace una copia al día de forma automática y se conservan las {s.keep} más recientes en: {[s.dir, ...s.mirrors].join(' y ')}. Para restaurar una copia, consulta docs/COPIAS.md.
          </p>
          <p className="xsmall faint">{s.files.length} copias guardadas en la carpeta principal.</p>
        </>
      )}
    </div>
  );
}

const STATUS: Record<IntegrationInfo['status'], { label: string; tone: 'green' | 'orange' | 'red' | 'blue' | undefined }> = {
  conectada: { label: 'Conectada', tone: 'green' },
  configurada: { label: 'Disponible', tone: 'blue' },
  no_configurada: { label: 'Sin configurar', tone: 'orange' },
  error: { label: 'Error', tone: 'red' },
  no_implementada: { label: 'Pendiente', tone: undefined },
};

export function IntegrationsList() {
  const q = useIntegrations();
  if (!q.data) return <p className="muted">Cargando…</p>;
  return (
    <ul className="list" style={{ marginTop: 16 }}>
      {q.data.map((i) => (
        <li key={i.id} className="list-item" style={{ alignItems: 'flex-start' }}>
          <div className="grow stack" style={{ gap: 4 }}>
            <div className="row-wrap">
              <strong>{i.name}</strong>
              <Badge tone={STATUS[i.status].tone}>{STATUS[i.status].label}</Badge>
              <span className="faint xsmall">{i.category}</span>
            </div>
            <p className="small">
              <span className="muted">Funciona hoy:</span> {i.works}
            </p>
            <p className="small">
              <span className="muted">Pendiente:</span> {i.pending}
            </p>
            {i.envVars.length > 0 && <p className="xsmall faint">Variables: {i.envVars.join(', ')}</p>}
            {i.lastError && <p className="xsmall text-red">Último error: {i.lastError}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}
