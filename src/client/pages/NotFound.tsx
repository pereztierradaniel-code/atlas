import { Link } from 'react-router';
import { Card, EmptyState } from '../components/ui';

export function NotFound() {
  return (
    <Card>
      <EmptyState title="Página no encontrada">
        <Link to="/">Volver al inicio</Link>
      </EmptyState>
    </Card>
  );
}
