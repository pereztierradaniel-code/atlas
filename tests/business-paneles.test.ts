// businessOS · lógica de los paneles (paso 3): filtro por negocio, series, variación, informes y fechas.
import { describe, expect, it } from 'vitest';
import type { BusinessCanal, BusinessNegocio, BusinessOficina, BusinessResumen, MetricaId } from '../src/shared/business';
import {
  TODOS,
  acumulada,
  canalDe,
  cuandoSale,
  datosMetrica,
  delNegocio,
  escalaY,
  formatoMetrica,
  haceCuanto,
  iniciales,
  informesPorSemana,
  interpolar,
  resumenGeneral,
  variacion,
} from '../src/client/pages/atlas/business/logicaPaneles';

const serie = <T,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
function negocio(id: string, base: number): BusinessNegocio {
  const m = (k: number) => ({ serie: serie(30, () => base * k), total: base * k * 30, periodo: base * k * 30, anterior: { serie: serie(30, () => base), total: base * 30 } });
  return {
    id,
    nombre: id,
    estado: 'activo',
    metricas: { ingresos: m(2), visualizaciones: m(1), seguidores: m(1), horas: m(1), publicaciones: m(1) } as Record<MetricaId, ReturnType<typeof m>>,
  };
}
const resumen: BusinessResumen = { disponible: true, aviso: null, demo: false, dias: serie(30, (i) => `2026-11-${String(i + 1).padStart(2, '0')}`), negocios: [negocio('a', 1), negocio('b', 3)] };

describe('datosMetrica', () => {
  it('un negocio: su serie y su total', () => {
    const d = datosMetrica(resumen, 'a', 'ingresos')!;
    expect(d.serie[0]).toBe(2);
    expect(d.total).toBe(60);
    expect(d.anterior.total).toBe(30);
  });
  it('todos los negocios: suma día a día y de los totales', () => {
    const d = datosMetrica(resumen, TODOS, 'visualizaciones')!;
    expect(d.serie[5]).toBe(4);
    expect(d.total).toBe(120);
    expect(d.anterior.serie[0]).toBe(4);
  });
  it('null si no hay datos o el negocio no existe', () => {
    expect(datosMetrica(null, TODOS, 'horas')).toBeNull();
    expect(datosMetrica(resumen, 'zzz', 'horas')).toBeNull();
  });
});

describe('variacion', () => {
  it('porcentaje redondeado frente al mes anterior', () => {
    expect(variacion(114, 100)).toBe(14);
    expect(variacion(82, 100)).toBe(-18);
  });
  it('sin referencia no hay variación', () => {
    expect(variacion(10, 0)).toBeNull();
  });
});

describe('series del gráfico', () => {
  it('acumulada suma hacia delante', () => {
    expect(acumulada([1, 0, 2, 3])).toEqual([1, 1, 3, 6]);
  });
  it('interpolar mezcla dos series de igual largo', () => {
    expect(interpolar([0, 10], [10, 20], 0.5)).toEqual([5, 15]);
  });
  it('interpolar con largos distintos usa el destino', () => {
    expect(interpolar([1], [4, 5], 0.5)).toEqual([4, 5]);
  });
  it('escalaY deja aire arriba y empieza en cero salvo en seguidores', () => {
    expect(escalaY([[0, 50], [100]], 'ingresos')).toEqual({ min: 0, max: 112 });
    const a = escalaY([[1000, 1010]], 'seguidores');
    expect(a.min).toBeGreaterThan(900);
    expect(a.max).toBeGreaterThan(1010);
  });
  it('escalaY con todo a cero no divide entre cero', () => {
    expect(escalaY([[0, 0]], 'horas')).toEqual({ min: 0, max: 1 });
  });
});

describe('delNegocio', () => {
  const xs = [{ negocio: 'a' }, { negocio: null }, { negocio: 'b' }];
  it('todos los negocios no filtra', () => {
    expect(delNegocio(xs, TODOS)).toHaveLength(3);
  });
  it('un negocio deja solo lo suyo', () => {
    expect(delNegocio(xs, 'a')).toEqual([{ negocio: 'a' }]);
  });
});

describe('informesPorSemana', () => {
  const of = { informes: [{ desde: '1', total: 3, porNegocio: { a: 1 } }, { desde: '2', total: 0, porNegocio: {} }] } as unknown as BusinessOficina;
  it('total de cada semana o solo los del negocio', () => {
    expect(informesPorSemana(of, TODOS)).toEqual([3, 0]);
    expect(informesPorSemana(of, 'a')).toEqual([1, 0]);
  });
});

describe('formato y textos', () => {
  it('formatoMetrica con su unidad', () => {
    expect(formatoMetrica(1234, 'ingresos')).toBe('1.234');
    expect(formatoMetrica(2.25, 'horas')).toBe('2,3');
  });
  it('haceCuanto en lenguaje llano', () => {
    const ahora = new Date('2026-12-10T12:00:00Z').getTime();
    expect(haceCuanto('2026-12-10T11:59:40Z', ahora)).toBe('ahora');
    expect(haceCuanto('2026-12-10T11:40:00Z', ahora)).toBe('hace 20 min');
    expect(haceCuanto('2026-12-10T09:00:00Z', ahora)).toBe('hace 3 h');
    expect(haceCuanto('2026-12-08T09:00:00Z', ahora)).toBe('hace 2 días');
  });
  it('iniciales de dos letras', () => {
    expect(iniciales('Analista de mercado')).toBe('AM');
    expect(iniciales('Coordinador')).toBe('CO');
  });
});

describe('próximos vídeos del canal', () => {
  it('dice hoy, mañana o el día, también de noche y al cambiar de año', () => {
    const tarde = new Date(2026, 11, 23, 23, 50);
    expect(cuandoSale('2026-12-23', '12:00', tarde)).toBe('Hoy 12:00');
    expect(cuandoSale('2026-12-24', '13:00', tarde)).toBe('Mañana 13:00');
    expect(cuandoSale('2026-12-25', '18:00', tarde)).toBe('25 dic 18:00');
    expect(cuandoSale('2027-01-01', '', new Date(2026, 11, 31, 1))).toBe('Mañana');
  });
});

const canal = (negocio: string, x: Partial<BusinessCanal>): BusinessCanal => ({ negocio, contenido: 'videos', vistas: null, redes: [], seguidores: null, seguidoresGanados: null, publicados: null, subidosSemana: null, videos: [], proximos: [], ...x });
const canales = [
  canal('canal-demo', {
    vistas: 1508,
    redes: [{ red: 'youtube', nombre: 'YouTube', vistas: 1185 }, { red: 'instagram', nombre: 'Instagram', vistas: null }],
    publicados: 2,
    subidosSemana: 2,
    videos: [{ id: 'p1', titulo: 'Bilbo', fecha: '2026-12-23', vistas: 98 }],
  }),
  canal('hotel', {
    contenido: 'publicaciones',
    vistas: 500,
    redes: [{ red: 'instagram', nombre: 'Instagram', vistas: 500 }],
    seguidores: 900,
    videos: [{ id: 'p1', titulo: 'Terraza', fecha: '2026-12-24', vistas: null }],
  }),
];
const estudio = { id: 'estudio-video', canales, investigaciones: [], informes: [] } as unknown as BusinessOficina;
const investigacion = { id: 'startup', investigaciones: [], informes: [{ desde: '1', total: 3, porNegocio: { hotel: 1 } }, { desde: '2', total: 2, porNegocio: {} }] } as unknown as BusinessOficina;

describe('canalDe: la oficina de vídeo según el negocio marcado', () => {
  it('un negocio: solo lo suyo', () => {
    expect(canalDe(estudio, 'canal-demo')).toMatchObject({ vistas: 1508, publicados: 2, contenido: 'videos' });
    expect(canalDe(estudio, 'hotel')).toMatchObject({ vistas: 500, seguidores: 900, publicados: null });
  });
  it('todos: suma lo que se sabe, junta las redes iguales y ordena lo último primero', () => {
    const t = canalDe(estudio, TODOS)!;
    expect(t).toMatchObject({ vistas: 2008, seguidores: 900, publicados: 2, seguidoresGanados: null });
    expect(t.redes.map((r) => [r.red, r.vistas])).toEqual([['youtube', 1185], ['instagram', 500]]);
    expect(t.videos.map((v) => [v.negocio, v.titulo])).toEqual([['hotel', 'Terraza'], ['canal-demo', 'Bilbo']]);
  });
  it('null si el negocio no tiene redes o la oficina no lleva canales', () => {
    expect(canalDe(estudio, 'startup')).toBeNull();
    expect(canalDe(investigacion, TODOS)).toBeNull();
  });
});

describe('resumenGeneral: el núcleo según el negocio marcado', () => {
  const valor = (negocio: string, r: BusinessResumen | null = resumen) => Object.fromEntries(resumenGeneral(r, [estudio, investigacion], negocio).map((c) => [c.id, c.total]));
  it('todos los negocios suma las métricas y todos los informes', () => {
    expect(valor(TODOS)).toEqual({ visualizaciones: 120, seguidores: 120, ingresos: 240, informes: 5, publicaciones: 120, horas: 120 });
  });
  it('un negocio: sus métricas y solo sus informes', () => {
    expect(valor('a')).toMatchObject({ visualizaciones: 30, ingresos: 60, informes: 0 });
    expect(valor('hotel').informes).toBe(1);
  });
  it('sin datos, null (los informes sí se saben)', () => {
    expect(valor(TODOS, null)).toEqual({ visualizaciones: null, seguidores: null, ingresos: null, informes: 5, publicaciones: null, horas: null });
  });
  it('un negocio sin dato no borra ni pone a cero la suma', () => {
    const vacio = negocio('c', 0);
    for (const m of Object.values(vacio.metricas)) m.total = null;
    expect(valor(TODOS, { ...resumen, negocios: [...resumen.negocios, vacio] }).ingresos).toBe(240);
    expect(valor('c', { ...resumen, negocios: [vacio] }).ingresos).toBeNull();
  });
});
