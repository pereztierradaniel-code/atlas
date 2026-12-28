import { describe, expect, it } from 'vitest';
import { REDIRECTS, SECCIONES, redirectFor, seccionDe, MOVIL } from '../src/client/lib/routes';

describe('navegación del rediseño', () => {
  it('tiene 7 secciones sin God eye ni Tiempo digital', () => {
    expect(SECCIONES.map((s) => s.to)).toEqual(['/', '/actualidad', '/organizacion', '/salud', '/finanzas', '/estadisticas', '/cerebro']);
    expect(SECCIONES.some((s) => /godeye|tiempo/.test(s.to))).toBe(false);
  });

  it('las pestañas de Organización y Salud siguen el orden acordado', () => {
    expect(SECCIONES.find((s) => s.to === '/organizacion')!.tabs!.map((t) => t.key)).toEqual(['organizador', 'tareas', 'proyectos', 'daily']);
    expect(SECCIONES.find((s) => s.to === '/salud')!.tabs!.map((t) => t.key)).toEqual(['gimnasio', 'nutricion', 'sueno', 'animo', 'conclusion']);
  });

  it.each([
    ['/godeye', '/'],
    ['/godeye/algo', '/'],
    ['/organizacion/tiempo', '/organizacion'],
    ['/organizacion/banco', '/finanzas'],
    ['/organizacion/calendario', '/'],
  ])('%s redirige a %s', (from, to) => {
    expect(redirectFor(from)).toBe(to);
  });

  it('no redirige las rutas vigentes', () => {
    for (const p of ['/', '/actualidad', '/organizacion/proyectos', '/salud/gimnasio', '/finanzas', '/cerebro']) expect(redirectFor(p)).toBeNull();
  });

  it('la tabla de redirecciones no apunta a rutas que a su vez redirigen', () => {
    for (const r of REDIRECTS) expect(redirectFor(r.to)).toBeNull();
  });

  it('sabe en qué sección está cada ruta', () => {
    expect(seccionDe('/').to).toBe('/');
    expect(seccionDe('/salud/sueno').to).toBe('/salud');
    expect(seccionDe('/finanzas').to).toBe('/finanzas');
    expect(seccionDe('/ruta-rara').to).toBe('/');
  });

  it('la barra móvil lleva 4 secciones y «Más»', () => {
    expect(MOVIL).toEqual(['/', '/actualidad', '/organizacion', '/salud']);
  });
});
