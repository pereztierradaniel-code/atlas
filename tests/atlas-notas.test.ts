import { describe, expect, it } from 'vitest';
import { notaHref, notasParaAbrir } from '../src/client/pages/atlas/oficinaLink';
import { rotuloModelo } from '../src/client/pages/atlas/RightColumn';
import { noteUrlPath } from '../electron/logic.mjs';
import type { AtlasNotice } from '../src/shared/atlas';

describe('abrir notas del segundo cerebro', () => {
  it('solo rutas relativas dentro del cerebro', () => {
    expect(notaHref('Oficina/Investigación/2026-11-21-patatas.md')).toBe(`/cerebro?nota=${encodeURIComponent('Oficina/Investigación/2026-11-21-patatas.md')}`);
    expect(notaHref(['Oficina', 'Inv', 'a.md'].join('\\'))).toBe(`/cerebro?nota=${encodeURIComponent('Oficina/Inv/a.md')}`);
    for (const mala of ['', '/etc/passwd', 'C:/Users/x.md', '../fuera.md', 'a/../../b.md']) expect(notaHref(mala)).toBeNull();
    // Electron aplica la misma regla.
    expect(noteUrlPath('Oficina/a.md')).toBe(notaHref('Oficina/a.md'));
    expect(noteUrlPath('../a.md')).toBeNull();
    expect(noteUrlPath(42)).toBeNull();
  });

  it('abre una vez cada aviso terminado con nota que llegó después de abrir la pantalla', () => {
    const aviso = (id: string, at: string, extra: Partial<AtlasNotice> = {}): AtlasNotice => ({ id, tipo: 'terminado', texto: 't', at, ...extra });
    const abiertas = new Set<string>();
    const desde = Date.parse('2026-11-21T10:00:00Z');
    const avisos = [
      aviso('viejo', '2026-11-21T09:00:00Z', { nota: 'a.md' }),
      aviso('nuevo', '2026-11-21T11:00:00Z', { nota: 'b.md' }),
      aviso('sin-nota', '2026-11-21T11:00:00Z'),
      aviso('error', '2026-11-21T11:00:00Z', { tipo: 'error', nota: 'c.md' }),
    ];
    expect(notasParaAbrir(avisos, abiertas, desde)).toEqual(['b.md']);
    expect(notasParaAbrir(avisos, abiertas, desde)).toEqual([]);
  });

  it('el rótulo del chat enseña el modelo gratuito o la cuota agotada', () => {
    expect(rotuloModelo(undefined)).toBe('Claude');
    const base = { pending: [], busy: false, error: null };
    expect(rotuloModelo({ ...base, modelo: 'nvidia/nemotron-3-ultra:free' })).toBe('nemotron-3-ultra:free');
    expect(rotuloModelo({ ...base, modelo: 'x:free', cuota: { agotada: true, reinicio: null } })).toBe('Cuota agotada');
  });
});
