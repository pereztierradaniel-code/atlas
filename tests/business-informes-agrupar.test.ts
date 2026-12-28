import { describe, expect, it } from 'vitest';
import { agruparInformes, type InformeCandidato } from '../src/server/business/oficinas';

const inf = (id: string, ambito: string, fecha: string, extra: Partial<InformeCandidato> = {}): InformeCandidato => ({
  id, ambito, fecha, nota: null, web: null, documento: null, leido: false, ...extra,
});

describe('agruparInformes: una investigación = un aviso', () => {
  it('junta las versiones (nota, web, documento) del mismo informe y deja la más reciente', () => {
    const grupos = agruparInformes([
      inf('web-ideas-de-negocio-con-ia-para-pequenos-negocios-monforte-web', 'Ideas de negocio con ia para pequenos negocios monforte web', '2026-12-10', { web: 'informes/x/index.html' }),
      inf('2026-12-10-ideas-de-negocio-con-ia-para-pequenos-negocios-monforte-web', 'Ideas de negocio con IA para pequeños negocios (Monforte) - Web', '2026-12-10'),
      inf('2026-12-09-ideas-de-negocio-con-ia-para-pequenos-negocios-monforte', 'Ideas de negocio con IA para pequeños negocios (Monforte)', '2026-12-09', { documento: 'a.docx' }),
      inf('2026-12-09 Ideas de negocio con IA para pequeños negocios (Monforte)', 'Ideas de negocio con IA para pequeños negocios (Monforte)', '2026-12-09', { nota: 'Investigaciones/a.md' }),
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]!.fecha).toBe('2026-12-10');
    expect(grupos[0]!.web).toBe('informes/x/index.html');
    expect(grupos[0]!.documento).toBe('a.docx');
    expect(grupos[0]!.nota).toBe('Investigaciones/a.md');
    expect(grupos[0]!.ambito).toBe('Ideas de negocio con IA para pequeños negocios (Monforte) - Web');
  });

  it('informes distintos siguen separados', () => {
    expect(agruparInformes([inf('a', 'Competencia en Toledo', '2026-12-10'), inf('b', 'Precios de temporada alta', '2026-12-10')])).toHaveLength(2);
  });

  it('si cualquiera de las versiones está leída, el grupo entero no avisa', () => {
    const grupos = agruparInformes([inf('a', 'Competencia en Toledo', '2026-12-10'), inf('b', '2026-12-09 Competencia en Toledo', '2026-12-09', { leido: true })]);
    expect(grupos).toHaveLength(0);
  });
});
