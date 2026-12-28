import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { OficinaPage } from './pages/oficina/Oficina';

// Solo para desarrollo: monta la oficina sin la puerta de acceso, para revisar el dibujo.
createRoot(document.getElementById('root')!).render(<OficinaPage />);
