import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, THEMES, normalizeTheme } from '../src/client/pages/atlas/theme';

describe('temas de Atlas', () => {
  it('azul por defecto y descarta valores desconocidos', () => {
    expect(DEFAULT_THEME).toBe('azul');
    expect(normalizeTheme(null)).toBe('azul');
    expect(normalizeTheme('morado')).toBe('azul');
    expect(normalizeTheme(3)).toBe('azul');
  });

  it('acepta los tres temas', () => {
    expect(normalizeTheme('verde')).toBe('verde');
    expect(normalizeTheme('rojo')).toBe('rojo');
  });

  it('en rojo el error es naranja para distinguirlo del tema', () => {
    expect(THEMES.rojo.bad).toBe('#ff9f1c');
    expect(THEMES.rojo.bad).not.toBe(THEMES.rojo.ac);
  });
});
