import { describe, expect, it } from 'vitest';
import { esMovil } from '../src/client/lib/movil';

const ventana = (movil: boolean, electron = false) =>
  ({ matchMedia: () => ({ matches: movil }), ...(electron ? { atlasShell: {} } : {}) }) as unknown as Window;

describe('Atlas no se abre en el móvil', () => {
  it('un teléfono cuenta como móvil', () => expect(esMovil(ventana(true))).toBe(true));
  it('un ordenador o la tele no', () => expect(esMovil(ventana(false))).toBe(false));
  it('la app de escritorio de Atlas nunca', () => expect(esMovil(ventana(true, true))).toBe(false));
});
