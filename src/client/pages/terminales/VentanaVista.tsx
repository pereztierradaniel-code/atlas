// Ventana flotante de la vista previa (/terminales/vista?url=…): la misma vista a ventana completa, con el tema
// de Terminales y los controles de ventana (pantalla, siempre encima, volver al panel).

import { useEffect, useState, type CSSProperties } from 'react';
import { leerTema, temaPorId } from './temas';
import { VistaPrevia } from './VistaPrevia';
import { urlDeRuta } from './vistaPreviaLogica';
import './terminales.css';

export function VentanaVistaPage() {
  const [url, setUrl] = useState<string | null>(() => urlDeRuta(window.location.search));
  const tema = temaPorId(leerTema());
  useEffect(() => {
    document.title = url ? `Vista previa · ${new URL(url).host}` : 'Vista previa';
  }, [url]);
  const cambiar = (nueva: string) => {
    setUrl(nueva);
    window.history.replaceState(null, '', `?url=${encodeURIComponent(nueva)}`);
  };
  return (
    <div className="tm-app tm-app-ventana" data-tema={tema.id} style={tema.vars as CSSProperties}>
      <VistaPrevia url={url} urls={url ? [url] : []} onUrl={cambiar} ventana />
    </div>
  );
}
