import { describe, expect, it } from 'vitest';
import { centerOnDisplay, normalizeSettings, previewBoundsFor, previewUrl } from '../electron/logic.mjs';

const ORIGEN = 'http://127.0.0.1:4310';
const principal = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const tele = { id: 2, bounds: { x: 1920, y: 0, width: 3840, height: 2160 }, workArea: { x: 1920, y: 0, width: 3840, height: 2120 } };

describe('previewUrl', () => {
  it('lleva a la ventana de vista previa del propio servidor con la web codificada', () => {
    expect(previewUrl(ORIGEN, 'http://localhost:5173/')).toBe(`${ORIGEN}/terminales/vista?url=http%3A%2F%2Flocalhost%3A5173%2F`);
    expect(previewUrl(ORIGEN, 'http://[::1]:3000/app')).toBe(`${ORIGEN}/terminales/vista?url=http%3A%2F%2F%5B%3A%3A1%5D%3A3000%2Fapp`);
  });

  it('rechaza webs que no son del propio PC, con usuario o al puerto del Personal OS', () => {
    for (const mala of ['https://example.com', 'http://192.168.1.5:5173', 'http://u:p@localhost:5173', 'http://localhost:4310/', 'file:///C:/x', 'nada', 42]) {
      expect(previewUrl(ORIGEN, mala)).toBeNull();
    }
  });
});

describe('normalizeSettings (vista previa)', () => {
  it('guarda tamaño, pantalla y «siempre encima» válidos', () => {
    const s = normalizeSettings({ previewBounds: { x: 10, y: 20, width: 900, height: 700 }, previewDisplayId: 2, previewOnTop: true });
    expect(s.previewBounds).toEqual({ x: 10, y: 20, width: 900, height: 700 });
    expect(s.previewDisplayId).toBe(2);
    expect(s.previewOnTop).toBe(true);
  });

  it('descarta basura', () => {
    const s = normalizeSettings({ previewBounds: { x: 'a', width: 10 }, previewDisplayId: 'x', previewOnTop: 'si' });
    expect(s.previewBounds).toBeNull();
    expect(s.previewDisplayId).toBeNull();
    expect(s.previewOnTop).toBe(false);
  });
});

describe('centerOnDisplay', () => {
  it('centra el tamaño en el área útil de la pantalla y lo recorta si no cabe', () => {
    expect(centerOnDisplay({ width: 1000, height: 600 }, tele)).toEqual({ x: 1920 + 1420, y: 760, width: 1000, height: 600 });
    expect(centerOnDisplay({ width: 5000, height: 5000 }, principal)).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
  });
});

describe('previewBoundsFor', () => {
  it('sin nada guardado: tamaño por defecto centrado en la pantalla elegida', () => {
    expect(previewBoundsFor(null, principal)).toEqual({ x: 410, y: 140, width: 1100, height: 760 });
  });

  it('respeta el sitio guardado si sigue dentro de esa pantalla', () => {
    const b = { x: 2000, y: 100, width: 900, height: 700 };
    expect(previewBoundsFor(b, tele)).toEqual(b);
  });

  it('si el sitio guardado ya no cae en la pantalla, lo recoloca centrado conservando el tamaño', () => {
    expect(previewBoundsFor({ x: 9000, y: 9000, width: 900, height: 700 }, principal)).toEqual({ x: 510, y: 170, width: 900, height: 700 });
  });
});
