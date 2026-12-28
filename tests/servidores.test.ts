import { describe, expect, it } from 'vitest';
import { acumularServidores, detectarServidores, esDireccionLocal } from '../src/shared/servidores';

describe('esDireccionLocal', () => {
  it('admite solo http a localhost, 127.0.0.1 o [::1] con puerto', () => {
    expect(esDireccionLocal('http://localhost:5173')).toBe(true);
    expect(esDireccionLocal('http://localhost:5173/ruta?x=1')).toBe(true);
    expect(esDireccionLocal('http://127.0.0.1:3000/')).toBe(true);
    expect(esDireccionLocal('http://[::1]:8080')).toBe(true);
  });

  it('rechaza todo lo demás', () => {
    expect(esDireccionLocal('https://example.com')).toBe(false);
    expect(esDireccionLocal('http://localhost.evil.com:80')).toBe(false);
    expect(esDireccionLocal('http://192.168.1.10:5173')).toBe(false);
    expect(esDireccionLocal('javascript:alert(1)')).toBe(false);
    expect(esDireccionLocal('file:///C:/x.html')).toBe(false);
    expect(esDireccionLocal('http://user:pw@localhost:5173')).toBe(false);
    expect(esDireccionLocal('no es url')).toBe(false);
  });

  it('no deja apuntar al propio Personal OS (puerto reservado)', () => {
    expect(esDireccionLocal('http://localhost:4310', [4310])).toBe(false);
    expect(esDireccionLocal('http://127.0.0.1:4310/api', [4310])).toBe(false);
    expect(esDireccionLocal('http://localhost:5173', [4310])).toBe(true);
  });
});

describe('detectarServidores', () => {
  it('encuentra las direcciones de Vite, Next y similares', () => {
    const lineas = [
      '  VITE v6.0.0  ready in 300 ms',
      '  ➜  Local:   http://localhost:5173/',
      '  ➜  Network: http://192.168.1.20:5173/',
      '- Local:        http://127.0.0.1:3000',
    ];
    expect(detectarServidores(lineas)).toEqual(['http://localhost:5173/', 'http://127.0.0.1:3000/']);
  });

  it('quita duplicados y puntuación del final', () => {
    const lineas = ['Abre http://localhost:8080.', 'ya en (http://localhost:8080)', 'http://[::1]:4000,'];
    expect(detectarServidores(lineas)).toEqual(['http://localhost:8080/', 'http://[::1]:4000/']);
  });

  it('ignora direcciones externas y puertos reservados', () => {
    expect(detectarServidores(['https://github.com/x', 'http://localhost:4310'], [4310])).toEqual([]);
  });

  it('sin líneas no devuelve nada', () => {
    expect(detectarServidores([])).toEqual([]);
  });
});

describe('acumularServidores', () => {
  it('pone las nuevas delante, sin repetir, y guarda como mucho 5', () => {
    const antes = ['http://localhost:1/', 'http://localhost:2/'];
    expect(acumularServidores(antes, ['http://localhost:3/', 'http://localhost:1/'])).toEqual([
      'http://localhost:3/',
      'http://localhost:1/',
      'http://localhost:2/',
    ]);
    const muchas = ['1', '2', '3', '4', '5', '6'].map((n) => `http://localhost:${n}/`);
    expect(acumularServidores([], muchas)).toHaveLength(5);
  });

  it('devuelve la misma lista si no hay nada nuevo (para no emitir cambios)', () => {
    const antes = ['http://localhost:1/'];
    expect(acumularServidores(antes, [])).toBe(antes);
    expect(acumularServidores(antes, ['http://localhost:1/'])).toBe(antes);
  });
});
