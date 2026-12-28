import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut, ShieldCheck, Smartphone } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuthStatus } from './AuthGate';
import { Badge, Button, Field, FormError } from './ui';
import { useToast } from './Toast';
import { IphoneAccess } from './IphoneAccess';

export function SecuritySettings() {
  const status = useAuthStatus();
  const s = status.data;
  if (!s) return null;
  return (
    <div className="stack" style={{ marginTop: 16, gap: 20 }}>
      <div className="row-wrap">
        <ShieldCheck size={18} color={s.configured ? 'var(--green)' : 'var(--orange)'} aria-hidden />
        <strong>{s.configured ? 'Contraseña configurada' : 'Sin contraseña'}</strong>
        <Badge tone={s.configured ? 'green' : 'orange'}>{s.configured ? 'Acceso protegido' : 'Solo accesible desde este equipo'}</Badge>
      </div>
      {s.configured ? <ChangePassword /> : s.canSetup ? <SetupPassword /> : <p className="small muted">La contraseña solo puede crearse desde el propio ordenador.</p>}
      {s.configured && s.authenticated && <Sessions />}
      <MobileAccess />
      <IphoneAccess />
    </div>
  );
}

function SetupPassword() {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ password: '', repeat: '' });
  const [error, setError] = useState<string | null>(null);
  const setup = useMutation({
    mutationFn: () => api.post('/auth/setup', { password: f.password }),
    onSuccess: () => {
      setF({ password: '', repeat: '' });
      void qc.invalidateQueries({ queryKey: ['auth'] });
      toast.show('Contraseña creada. A partir de ahora se pedirá siempre.', 'success');
    },
    onError: (e: Error) => setError(e instanceof ApiError ? (Object.values(e.fields)[0] ?? e.message) : e.message),
  });
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (f.password !== f.repeat) return setError('Las contraseñas no coinciden');
        setError(null);
        setup.mutate();
      }}
    >
      <p className="small muted">
        Crea una contraseña para poder usar Personal OS desde el móvil. Una vez creada se pedirá en todos los dispositivos, también en este. Usa al menos 10
        caracteres; mejor una frase que no uses en ningún otro sitio. Se guarda cifrada con scrypt y nunca en claro.
      </p>
      <FormError message={error} />
      <div className="form-grid">
        <Field label="Nueva contraseña" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <Field label="Repite la contraseña" type="password" autoComplete="new-password" value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value })} />
      </div>
      <Button type="submit" variant="primary" style={{ alignSelf: 'flex-start' }} loading={setup.isPending} disabled={f.password.length < 10}>
        Crear contraseña
      </Button>
    </form>
  );
}

function ChangePassword() {
  const toast = useToast();
  const [f, setF] = useState({ current: '', next: '', repeat: '' });
  const [error, setError] = useState<string | null>(null);
  const change = useMutation({
    mutationFn: () => api.post('/auth/password', { current: f.current, next: f.next }),
    onSuccess: () => {
      setF({ current: '', next: '', repeat: '' });
      toast.show('Contraseña cambiada. Se han cerrado las sesiones de otros dispositivos.', 'success');
    },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (f.next !== f.repeat) return setError('Las contraseñas nuevas no coinciden');
        setError(null);
        change.mutate();
      }}
    >
      <h3 className="small" style={{ fontWeight: 600 }}>
        Cambiar contraseña
      </h3>
      <FormError message={error} />
      <div className="form-grid">
        <Field className="full" label="Contraseña actual" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
        <Field label="Nueva contraseña" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />
        <Field label="Repite la nueva" type="password" autoComplete="new-password" value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value })} />
      </div>
      <Button type="submit" style={{ alignSelf: 'flex-start' }} loading={change.isPending} disabled={!f.current || f.next.length < 10}>
        Cambiar contraseña
      </Button>
    </form>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const toast = useToast();
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSuccess: () => {
      qc.clear();
      void qc.invalidateQueries({ queryKey: ['auth'] });
    },
  });
  const logoutAll = useMutation({
    mutationFn: () => api.post('/auth/logout-all'),
    onSuccess: () => toast.show('Se han cerrado las sesiones de los demás dispositivos', 'success'),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  return (
    <div className="row-wrap">
      <Button onClick={() => logout.mutate()} loading={logout.isPending}>
        <LogOut size={15} aria-hidden /> Cerrar sesión
      </Button>
      <Button variant="ghost" onClick={() => logoutAll.mutate()} loading={logoutAll.isPending}>
        Cerrar sesión en los demás dispositivos
      </Button>
    </div>
  );
}

function MobileAccess() {
  return (
    <div className="stack" style={{ gap: 8, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
      <h3 className="row small" style={{ fontWeight: 600 }}>
        <Smartphone size={16} aria-hidden /> Usarla desde el móvil (Tailscale)
      </h3>
      <p className="small muted">
        Tailscale crea una red privada cifrada entre tus dispositivos. Es gratis para uso personal y la app no queda expuesta a Internet.
      </p>
      <ol className="steps">
        <li>Crea la contraseña de arriba.</li>
        <li>
          Instala Tailscale en el ordenador y en el móvil e inicia sesión con la misma cuenta. En la consola de Tailscale activa <em>MagicDNS</em> y{' '}
          <em>HTTPS Certificates</em>.
        </li>
        <li>
          Compila y arranca en modo producción: <code>npm.cmd run build</code> y después <code>npm.cmd start</code> (o <code>Iniciar-produccion.cmd</code>).
        </li>
        <li>
          En el ordenador ejecuta <code>tailscale serve --bg 4310</code>. Te mostrará una dirección como <code>https://tu-pc.tu-red.ts.net</code>.
        </li>
        <li>
          Añade ese nombre a <code>.env</code>: <code>ALLOWED_HOSTS=tu-pc.tu-red.ts.net</code> y reinicia.
        </li>
        <li>Abre esa dirección en el móvil, inicia sesión y elige «Añadir a pantalla de inicio».</li>
      </ol>
      <p className="xsmall faint">Detalles en docs/ACCESO-MOVIL.md.</p>
    </div>
  );
}
