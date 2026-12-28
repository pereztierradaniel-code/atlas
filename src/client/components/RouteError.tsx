// Pantalla de error de las rutas (sustituye a "Unexpected Application Error" de React Router).

import { useRouteError } from 'react-router';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { isChunkLoadError } from '../lib/lazyPage';
import { Button, Card } from './ui';

export function RouteError() {
  const error = useRouteError();
  const outdated = isChunkLoadError(error);
  const detail = error instanceof Error ? error.message : String(error);
  return (
    <Card title={outdated ? 'Hay una versión nueva de la app' : 'Esta página no se ha podido mostrar'} icon={<AlertTriangle size={18} />} tone="orange">
      <p className="small muted">
        {outdated
          ? 'La app se ha actualizado mientras la tenías abierta. Recarga para usar la versión nueva; tus datos no se pierden.'
          : 'Ha ocurrido un error inesperado. Recargar suele resolverlo; si se repite, copia el detalle de abajo.'}
      </p>
      <Button variant="primary" onClick={() => window.location.reload()} style={{ alignSelf: 'flex-start' }}>
        <RotateCw size={16} aria-hidden /> Recargar
      </Button>
      {!outdated && (
        <details className="xsmall faint">
          <summary>Detalle técnico</summary>
          <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{detail}</pre>
        </details>
      )}
    </Card>
  );
}
