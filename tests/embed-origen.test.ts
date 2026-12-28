import { describe, expect, it } from 'vitest';
import { origenDelMarco } from '../src/client/lib/embed';

describe('origenDelMarco: a quién habla la ventana de cristal', () => {
  const base = 'http://127.0.0.1:4310/atlas';

  it('una ruta relativa es del mismo origen que Atlas', () => {
    expect(origenDelMarco('/?embed=atlas&tema=azul', base)).toBe('http://127.0.0.1:4310');
  });

  it('el Dashboard de negocios es su propio origen (otro puerto)', () => {
    expect(origenDelMarco('http://127.0.0.1:4320/?embed=atlas&tema=verde', base)).toBe('http://127.0.0.1:4320');
  });

  it('una dirección rota no da origen (no se habla con nadie)', () => {
    expect(origenDelMarco('http://[mal', base)).toBeNull();
  });

  it('esquemas que no son http(s) no cuentan', () => {
    expect(origenDelMarco('javascript:alert(1)', base)).toBeNull();
    expect(origenDelMarco('data:text/html,hola', base)).toBeNull();
  });
});
