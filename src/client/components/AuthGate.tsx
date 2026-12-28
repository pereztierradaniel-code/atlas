// Puerta de acceso: muestra el inicio de sesion cuando el servidor lo exige.

import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import { api, AUTH_EVENT } from '../lib/api';
import { Button, Field, FormError, LoadingBlock } from './ui';

export interface AuthStatus {
  configured: boolean;
  requiresAuth: boolean;
  authenticated: boolean;
  canSetup: boolean;
  local: boolean;
}

export function useAuthStatus() {
  return useQuery({ queryKey: ['auth'], queryFn: () => api.get<AuthStatus>('/auth/status'), staleTime: 60_000, retry: 1 });
}

export function AuthGate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const status = useAuthStatus();

  useEffect(() => {
    const onRequired = () => void qc.invalidateQueries({ queryKey: ['auth'] });
    window.addEventListener(AUTH_EVENT, onRequired);
    return () => window.removeEventListener(AUTH_EVENT, onRequired);
  }, [qc]);

  if (status.isLoading) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <LoadingBlock />
        </div>
      </div>
    );
  }
  if (status.error) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <FormError message={(status.error as Error).message} />
          <Button onClick={() => status.refetch()}>Reintentar</Button>
        </div>
      </div>
    );
  }
  const s = status.data!;
  if (s.requiresAuth && !s.authenticated) return <LoginScreen status={s} />;
  return <>{children}</>;
}

function LoginScreen({ status }: { status: AuthStatus }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const login = useMutation({
    mutationFn: () => api.post('/auth/login', { password }),
    onSuccess: () => {
      setPassword('');
      // Tras iniciar sesion se recargan todos los datos.
      void qc.invalidateQueries();
    },
    onError: (e: Error) => setError(e.message),
  });

  return (
    <main className="auth-screen">
      <form
        className="auth-card"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          login.mutate();
        }}
      >
        <div className="row">
          <span className="brand-mark" aria-hidden>
            P
          </span>
          <div>
            <h1 className="card-title" style={{ fontSize: 'var(--fs-lg)' }}>
              Personal OS
            </h1>
            <p className="card-subtitle">Acceso privado</p>
          </div>
        </div>
        {status.configured ? (
          <>
            <Field
              label="Contraseña"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <FormError message={error} />
            <Button type="submit" variant="primary" loading={login.isPending} disabled={!password}>
              <LockKeyhole size={16} aria-hidden /> Entrar
            </Button>
          </>
        ) : (
          <p className="small muted">
            Para acceder desde otro dispositivo primero hay que crear una contraseña. Hazlo en el propio ordenador: abre <strong>http://127.0.0.1</strong> y ve a{' '}
            <strong>Ajustes → Seguridad</strong>.
          </p>
        )}
      </form>
    </main>
  );
}
