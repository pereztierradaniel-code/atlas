import { describe, expect, it } from 'vitest';
import { ponerIcono } from '../src/client/lib/iconoPagina';

const enlace = (href: string) => ({ href, getAttribute: () => '', setAttribute(_n: string, v: string) { this.href = v; } });

function documento() {
  const icon = Object.assign(enlace('/favicon.svg'), {});
  const apple = enlace('/icons/apple-touch-icon.png');
  for (const e of [icon, apple]) e.getAttribute = () => e.href;
  const doc = {
    title: 'Personal OS',
    querySelector: (s: string) => (s.includes('apple') ? apple : icon),
  };
  return { doc: doc as unknown as Document, icon, apple };
}

describe('icono propio por página', () => {
  it('cambia favicon, icono del móvil y título, y los restaura al salir', () => {
    const { doc, icon, apple } = documento();
    const restaurar = ponerIcono(doc, 'terminales');
    expect([icon.href, apple.href, doc.title]).toEqual(['/icons/terminales.svg', '/icons/terminales-180.png', 'Terminales']);
    restaurar();
    expect([icon.href, apple.href, doc.title]).toEqual(['/favicon.svg', '/icons/apple-touch-icon.png', 'Personal OS']);
  });
});
