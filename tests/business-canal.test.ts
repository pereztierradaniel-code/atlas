// Barra derecha del Estudio de vídeo en businessOS: cifras del canal en lugar de informes.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BusinessOficinas, BusinessResumen } from '../src/shared/business';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { Office } from '../src/server/oficina/office';
import { redesCanal, resumenCanal } from '../src/server/oficina/plantas/estudio-canal';
import { FuenteEstudio } from '../src/server/oficina/plantas/estudio-video';

const HOY = '2026-12-23';
const TZ = 'Europe/Madrid';
const sale = (fecha: string, ...redes: string[]) => Object.fromEntries(redes.map((r) => [r, { estado: 'publicado', fecha }]));
const CANAL = {
  version: 1,
  piezas: [
    { id: 'viejo', titulo: 'Viejo', estado: 'publicado', publicacion: sale('2026-12-10T19:00:00Z', 'youtube', 'tiktok') },
    // Las 23:30 UTC del 16 son ya el 17 en Madrid: entra en los últimos 7 días.
    { id: 'nuevo', titulo: 'Nuevo', estado: 'publicado', publicacion: sale('2026-12-16T23:30:00Z', 'youtube', 'instagram') },
    { id: 'bilbo', titulo: 'Método Bilbo', estado: 'programado', aprobacion: { publicar: { fecha: '2026-12-23', hora: '12:00' } }, publicacion: { youtube: { estado: 'programado' } } },
    { id: 'leo', titulo: 'Leo', estado: 'video_listo', fecha: '2026-12-24', hora: '13:00' },
    { id: 'pasado', titulo: 'Sin aprobar a tiempo', estado: 'video_listo', fecha: '2026-12-20', hora: '13:00' },
  ],
  seguidores: [
    { fecha: '2026-12-14', youtube: 10, tiktok: 40 },
    { fecha: '2026-12-22', tiktok: 60, instagram: 5 },
  ],
};
const EST = {
  version: 1,
  mirado: '2026-12-23T09:00:00Z',
  videos: {
    viejo: { youtube: [{ dia: '2026-12-12', vistas: 100 }, { dia: '2026-12-22', vistas: 150 }], tiktok: [{ dia: '2026-12-22', vistas: 1000 }] },
    nuevo: { instagram: [{ dia: '2026-12-22', vistas: 30, seguidores: 3 }] },
  },
};

const HOTEL = {
  negocios: [{ id: 'hotel', nombre: 'Hotel' }],
  semanas: [{ negocioId: 'hotel', red: 'instagram', semana: '2026-12-14', seguidores: 300, alcance: 50, impresiones: 700 }],
  publicaciones: [
    { negocioId: 'hotel', red: 'instagram', fecha: '2026-12-20', titulo: 'Terraza', estado: 'publicada' },
    { negocioId: 'hotel', red: 'instagram', fecha: '2026-12-27', titulo: 'Brunch', estado: 'pendiente' },
  ],
};

describe('visualizaciones por día', () => {
  it('lo nuevo entre fotos, repartido entre los días sin foto, y la suma es el total', () => {
    const { vistas, publicaciones } = redesCanal(CANAL, EST, TZ);
    const dia = (d: string) => vistas.filter((x) => x.fecha === d).reduce((s, x) => s + x.v, 0);
    expect(vistas.reduce((s, x) => s + x.v, 0)).toBeCloseTo(1180);
    // YouTube del «viejo»: 100 entre el 10 y el 12, 50 entre el 13 y el 22; TikTok: 1000 entre el 10 y el 22.
    expect(dia('2026-12-11')).toBeCloseTo(100 / 3 + 1000 / 13);
    expect(dia('2026-12-15')).toBeCloseTo(5 + 1000 / 13);
    expect(dia('2026-12-09')).toBe(0);
    expect(publicaciones.sort()).toEqual(['2026-12-10', '2026-12-17']);
  });
});

describe('cifras del canal', () => {
  const c = resumenCanal(CANAL, EST, HOY, TZ);

  it('suma las visualizaciones de la última foto de cada vídeo y red', () => {
    expect(c.vistas).toBe(1180);
    expect(c.redes.map((r) => [r.red, r.vistas])).toEqual([['youtube', 150], ['tiktok', 1000], ['instagram', 30]]);
  });

  it('seguidores: el último dato de cada red y lo ganado desde hace una semana', () => {
    expect(c.seguidores).toBe(75); // youtube 10, tiktok 60, instagram 5
    expect(c.seguidoresGanados).toBe(20); // solo las redes que ya tenían dato hace 7 días
  });

  it('sin seguidores apuntados, los que dan los propios vídeos', () => {
    const s = resumenCanal({ ...CANAL, seguidores: undefined }, EST, HOY, TZ);
    expect([s.seguidores, s.seguidoresGanados]).toEqual([null, 3]);
  });

  it('cada vídeo cuenta una vez aunque salga en tres redes', () => {
    expect([c.publicados, c.subidosSemana]).toEqual([2, 1]);
    expect(c.videos).toEqual([
      { id: 'nuevo', titulo: 'Nuevo', fecha: '2026-12-17', vistas: 30 },
      { id: 'viejo', titulo: 'Viejo', fecha: '2026-12-10', vistas: 1150 },
    ]);
  });

  it('próximos: lo programado y lo que espera, por fecha y sin lo pasado', () => {
    expect(c.proximos).toEqual([
      { id: 'bilbo', titulo: 'Método Bilbo', fecha: '2026-12-23', hora: '12:00', estado: 'programado' },
      { id: 'leo', titulo: 'Leo', fecha: '2026-12-24', hora: '13:00', estado: 'por-aprobar' },
    ]);
  });

  it('lo que no se sabe es null, nunca un cero inventado', () => {
    for (const [canal, est] of [[null, null], ['roto', 3], [{ piezas: [null, 7] }, { videos: { x: null } }]]) {
      expect(resumenCanal(canal, est, HOY, TZ)).toMatchObject({ vistas: null, seguidores: null, seguidoresGanados: null, publicados: 0, subidosSemana: 0, videos: [], proximos: [] });
    }
    expect(resumenCanal(CANAL, null, HOY, TZ).videos[0]!.vistas).toBeNull();
  });
});

describe('GET /api/business/oficinas con el estudio', () => {
  it('cada aviso con su hora y su sección, sin perder ninguno aunque haya muchos o se llamen igual', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canal-'));
    mkdirSync(join(dir, 'datos'));
    const listos = Array.from({ length: 8 }, (_, i) => ({ id: `v${i}`, titulo: i < 2 ? 'Igual' : `V${i}`, estado: 'video_listo', historial: [{ fecha: `2026-12-2${i < 4 ? 1 : 2}T0${i}:00:00Z` }] }));
    const medias = { id: 'm', titulo: 'Medias', estado: 'publicado', publicacion: { youtube: { estado: 'publicado', fecha: '2026-12-22T10:00:00Z' }, tiktok: { estado: 'fallo', fecha: '2026-12-22T10:05:00Z' } } };
    writeFileSync(join(dir, 'datos', 'canal.json'), JSON.stringify({ piezas: [...listos, medias] }));
    const ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: join(dir, 'cerebro') }), { now: () => new Date('2026-12-23T10:30:00Z') });
    const office = new Office(ctx, { recordDir: null, fuentes: { 'estudio-video': new FuenteEstudio(dir, () => ctx.now()) } });
    try {
      const res = await createApp(ctx, { ai: null, office }).request('/api/business/oficinas', { headers: { host: '127.0.0.1:4310' } });
      const mios = ((await res.json()) as BusinessOficinas).avisos.flatMap((x) => (x.piso === 'estudio-video' && x.tipo === 'aprobacion' ? [x] : []));
      expect(mios).toHaveLength(9);
      expect(new Set(mios.map((x) => x.id)).size).toBe(9);
      expect(mios.find((x) => x.texto.includes('V5'))!.at).toBe('2026-12-22T05:00:00Z');
      const fallo = mios.find((x) => x.texto.includes('Medias'))!;
      expect(fallo).toMatchObject({ abre: 'publicados', at: '2026-12-22T10:05:00Z' });
    } finally {
      office.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('trae el canal solo en su piso y cada cosa por aprobar como un aviso', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canal-'));
    mkdirSync(join(dir, 'datos'));
    writeFileSync(join(dir, 'datos', 'canal.json'), JSON.stringify(CANAL));
    writeFileSync(join(dir, 'datos', 'estadisticas.json'), JSON.stringify(EST));
    const businessDataPath = join(dir, 'datos.json');
    writeFileSync(businessDataPath, JSON.stringify(HOTEL));
    const ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: join(dir, 'cerebro'), businessDataPath }), { now: () => new Date('2026-12-23T10:30:00Z') });
    const office = new Office(ctx, { recordDir: null, fuentes: { 'estudio-video': new FuenteEstudio(dir, () => ctx.now()) } });
    try {
      const app = createApp(ctx, { ai: null, office });
      const res = await app.request('/api/business/oficinas', { headers: { host: '127.0.0.1:4310' } });
      const r = (await res.json()) as BusinessOficinas;
      const estudio = r.oficinas.filter((o) => o.canales);
      expect(estudio.map((o) => o.id)).toEqual(['estudio-video']);
      expect(estudio[0]!.canales!.map((c) => [c.negocio, c.vistas, c.seguidores, c.publicados])).toEqual([['canal-demo', 1180, 75, 2], ['hotel', 700, 300, 1]]);
      expect(estudio[0]!.canales![1]!.proximos.map((x) => [x.titulo, x.estado])).toEqual([['Brunch', 'por-aprobar']]);
      // Lo del estudio es de «Canal demo», no del hotel.
      expect(estudio[0]!.agentes.every((a) => a.negocio === 'canal-demo')).toBe(true);
      const { negocios } = (await (await app.request('/api/business/resumen', { headers: { host: '127.0.0.1:4310' } })).json()) as BusinessResumen;
      expect(negocios.map((n) => [n.id, n.estado])).toEqual([['hotel', 'activo'], ['canal-demo', 'activo'], ['startup', 'en-construccion']]);
      const m = negocios[1]!.metricas;
      expect([m.visualizaciones.total, m.seguidores.total, m.publicaciones.total, m.ingresos.total, m.horas.total]).toEqual([1180, 75, 1, null, null]);
      const mios = r.avisos.filter((x) => x.piso === 'estudio-video');
      expect(mios.map((x) => x.texto)).toEqual(['Mira y aprueba el vídeo «Leo»', 'Mira y aprueba el vídeo «Sin aprobar a tiempo»']);
      expect(mios.every((x) => x.tipo === 'aprobacion' && x.abre === 'aprobar')).toBe(true);
      expect(mios.every((x) => x.negocio === 'canal-demo')).toBe(true);
      expect(new Set(mios.map((x) => x.id)).size).toBe(2);
    } finally {
      office.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
