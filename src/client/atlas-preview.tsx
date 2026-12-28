import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { AtlasPage } from './pages/atlas/Atlas';

// Solo para desarrollo: monta Atlas sin la puerta de acceso, para revisar el diseno.
createRoot(document.getElementById('root')!).render(<AtlasPage />);
