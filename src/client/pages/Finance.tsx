import { api } from '../lib/api';
import { Button } from '../components/ui';
import { useToast } from '../components/Toast';
import { BankTab } from './org/Bank';

/** Finanzas: el antiguo Banco, ahora con entrada propia en la navegación. */
export function FinancePage() {
  return (
    <div className="stack" style={{ gap: 20 }}>
      <AbrirNegocios />
      <BankTab />
    </div>
  );
}

/** El dashboard de negocios solo escucha en este PC: en el móvil el botón no aparece. */
function AbrirNegocios() {
  const toast = useToast();
  if (!['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) return null;
  const abrir = () =>
    api.post('/apps/negocios/abrir', {}).then(
      () => toast.show('Abriendo el dashboard de negocios…'),
      (e: Error) => toast.show(e.message, 'error'),
    );
  return (
    <div className="row" style={{ justifyContent: 'flex-end' }}>
      <Button onClick={() => void abrir()}>
        <img src="/icons/negocios.svg" alt="" width={20} height={20} /> Negocios
      </Button>
    </div>
  );
}
