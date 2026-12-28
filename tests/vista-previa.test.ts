import { describe, expect, it } from 'vitest';
import {
  DISPOSITIVOS,
  escalaDispositivos,
  leerDispositivos,
  rutaVentana,
  servidoresDe,
  urlDeRuta,
  webPermitida,
} from '../src/client/pages/terminales/vistaPreviaLogica';

describe('escalaDispositivos', () => {
  it('no amplía nunca (máximo 1)', () => {
    expect(escalaDispositivos(['movil'], 5000, 5000)).toBe(1);
  });

  it('encoge para que quepan todos los marcos a lo ancho y a lo alto', () => {
    const { escritorio, tablet, movil } = DISPOSITIVOS;
    const ancho = escritorio.ancho + tablet.ancho + movil.ancho;
    const e = escalaDispositivos(['escritorio', 'tablet', 'movil'], ancho / 2 + 2 * 16, 5000, 16);
    expect(e).toBeCloseTo(0.5, 3);
    expect(escalaDispositivos(['tablet'], 5000, tablet.alto / 4)).toBeCloseTo(0.25, 3);
  });

  it('sin dispositivos o sin espacio devuelve 1 o un mínimo positivo', () => {
    expect(escalaDispositivos([], 800, 600)).toBe(1);
    expect(escalaDispositivos(['escritorio'], 0, 0)).toBeGreaterThan(0);
  });
});

describe('leerDispositivos', () => {
  it('acepta solo dispositivos conocidos, sin repetir y en orden fijo', () => {
    expect(leerDispositivos('["movil","escritorio","movil","nevera"]')).toEqual(['escritorio', 'movil']);
  });

  it('con datos rotos o vacíos vuelve a escritorio', () => {
    expect(leerDispositivos('{')).toEqual(['escritorio']);
    expect(leerDispositivos('[]')).toEqual(['escritorio']);
    expect(leerDispositivos(null)).toEqual(['escritorio']);
  });
});

describe('servidoresDe', () => {
  it('junta las webs de todas las terminales sin repetir, primero la seleccionada', () => {
    const sesiones = [
      { id: 'a', servidores: ['http://localhost:3000/'] },
      { id: 'b', servidores: ['http://localhost:5173/', 'http://localhost:3000/'] },
    ];
    expect(servidoresDe(sesiones, 'b')).toEqual(['http://localhost:5173/', 'http://localhost:3000/']);
    expect(servidoresDe(sesiones, null)).toEqual(['http://localhost:3000/', 'http://localhost:5173/']);
  });
});

describe('rutaVentana / urlDeRuta', () => {
  it('la ventana flotante lleva la web en la ruta y solo admite webs locales', () => {
    const ruta = rutaVentana('http://localhost:5173/');
    expect(ruta).toBe('/terminales/vista?url=http%3A%2F%2Flocalhost%3A5173%2F');
    expect(urlDeRuta('?url=http%3A%2F%2Flocalhost%3A5173%2F')).toBe('http://localhost:5173/');
    expect(urlDeRuta('?url=https%3A%2F%2Fevil.com')).toBeNull();
    expect(urlDeRuta('')).toBeNull();
  });

  it('nunca acepta el puerto de la propia página (se saldría del sandbox al compartir origen)', () => {
    expect(urlDeRuta('?url=http%3A%2F%2F127.0.0.1%3A4310%2F', '4310')).toBeNull();
    expect(webPermitida('http://localhost:4310/terminales', '4310')).toBe(false);
    expect(webPermitida('http://localhost:5173/', '4310')).toBe(true);
    expect(webPermitida(null, '4310')).toBe(false);
  });
});
