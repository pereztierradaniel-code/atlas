import { describe, expect, it } from 'vitest';
import { formatAtlasDate, greeting } from '../src/client/pages/atlas/format';

describe('greeting', () => {
  it('saluda segun la hora', () => {
    expect(greeting(7)).toBe('Buenos días');
    expect(greeting(12)).toBe('Buenos días');
    expect(greeting(13)).toBe('Buenas tardes');
    expect(greeting(19)).toBe('Buenas tardes');
    expect(greeting(20)).toBe('Buenas noches');
    expect(greeting(3)).toBe('Buenas noches');
  });
});

describe('formatAtlasDate', () => {
  it('usa el formato «Jueves, 12 de noviembre - 00:00:00»', () => {
    expect(formatAtlasDate(new Date(2026, 10, 12, 0, 0, 0))).toBe('Jueves, 12 de noviembre - 00:00:00');
  });
  it('mantiene 24 horas y rellena con ceros', () => {
    expect(formatAtlasDate(new Date(2026, 10, 9, 18, 5, 7))).toBe('Lunes, 9 de noviembre - 18:05:07');
  });
});
