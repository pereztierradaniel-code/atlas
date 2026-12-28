// Oficina y Terminales tienen logo propio: mientras se ven, cambian el icono y el título de la pestaña.
import { useEffect, type ReactNode } from 'react';

const TITULOS = { oficina: 'Oficina', terminales: 'Terminales' } as const;
export type PaginaConIcono = keyof typeof TITULOS;

export function ponerIcono(doc: Document, nombre: PaginaConIcono): () => void {
  const cambios = [
    ['link[rel="icon"]', `/icons/${nombre}.svg`],
    ['link[rel="apple-touch-icon"]', `/icons/${nombre}-180.png`],
  ] as const;
  const restaurar = cambios.map(([selector, href]) => {
    const enlace = doc.querySelector(selector);
    const antes = enlace?.getAttribute('href');
    enlace?.setAttribute('href', href);
    return () => {
      if (antes) enlace?.setAttribute('href', antes);
    };
  });
  const titulo = doc.title;
  doc.title = TITULOS[nombre];
  return () => {
    restaurar.forEach((r) => r());
    doc.title = titulo;
  };
}

export function ConIcono({ nombre, children }: { nombre: PaginaConIcono; children: ReactNode }) {
  useEffect(() => ponerIcono(document, nombre), [nombre]);
  return children;
}
