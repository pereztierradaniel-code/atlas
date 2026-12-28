import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ESTUDIO_TEAM, type FloorActivity } from '@shared/oficina';
import { actividadEstudio, FuenteEstudio } from '../src/server/oficina/plantas/estudio-video';
import { agentesDeOficina, detectarAvisos, motivoAyuda } from '../src/server/oficina/avisos';
import { registroPlantas } from '../src/server/oficina/plantas/registro';
import { CAPAS } from '../src/client/pages/oficina/estudio/decorado';
import { resolverPlanta } from '../src/server/atlas-motor/delegacion';

const AHORA = new Date('2026-12-22T19:30:00Z');
const canal = (piezas: unknown[] = [], extra: object = {}) => ({ version: 1, ideas: [], semanas: [], piezas, ...extra });
const pieza = (estado: string, extra: object = {}) => ({ id: 'p1', titulo: 'La sexta prenda', estado, historial: [{ fecha: '2026-12-22T19:00:00Z', estado }], ...extra });
const progreso = (paso: string, desde = '2026-12-22T19:20:00Z') => ({ paso, pieza: 'p1', desde });
const quien = (a: FloorActivity, id: string) => a.workers.find((w) => w.id === id)!;
const estados = (a: FloorActivity) => Object.fromEntries(a.workers.map((w) => [w.id, w.estado]));

describe('piso Estudio de vídeo: del estado real a las personitas', () => {
  it('sin datos o sin trabajo, los seis descansan', () => {
    for (const c of [null, undefined, 'roto', {}, { piezas: 'x', semanas: 3 }, canal(), canal([null, 7, pieza('publicado')])]) {
      const a = actividadEstudio(c, null, AHORA);
      expect(a.workers.map((w) => w.id)).toEqual(ESTUDIO_TEAM.map((w) => w.id));
      expect(new Set(Object.values(estados(a)))).toEqual(new Set(['descansando']));
      expect(a).toMatchObject({ tarea: null, progreso: 0, demo: false });
    }
  });

  it.each([
    ['plan', 'coordinador'],
    ['radar', 'cazatendencias'],
    ['guion', 'guion'],
    ['cambios', 'guion'],
    ['video', 'arte'],
    ['planos', 'arte'],
    ['voz', 'sonido'],
    ['montaje', 'sonido'],
  ])('con el paso «%s» trabaja solo %s', (paso, id) => {
    const a = actividadEstudio(canal([pieza('generando')]), progreso(paso), AHORA);
    expect(a.workers.filter((w) => w.estado === 'trabajando').map((w) => w.id)).toEqual([id]);
    expect(quien(a, id).desde).toBe('2026-12-22T19:20:00Z');
    if (!['plan', 'radar', 'guion', 'cambios'].includes(paso)) expect(quien(a, id).actividad).toContain('La sexta prenda');
  });

  it('un paso de hace horas es de un proceso muerto: no se enseña como trabajo', () => {
    const a = actividadEstudio(canal(), progreso('montaje', '2026-12-22T15:00:00Z'), AHORA);
    expect(quien(a, 'sonido').estado).toBe('descansando');
  });

  it.each([
    ['elegir_idea', 'guion'],
    ['guion_borrador', 'guion'],
    ['video_listo', 'sonido'],
    ['error', 'coordinador'],
  ])('una pieza en «%s» pide ayuda por boca de %s', (estado, id) => {
    const a = actividadEstudio(canal([pieza(estado)]), null, AHORA);
    expect(a.workers.filter((w) => w.estado === 'ayuda').map((w) => w.id)).toEqual([id]);
    expect(quien(a, id).actividad).toContain('La sexta prenda');
  });

  it('una semana en borrador la pregunta Dirección; un «dudoso» o un fallo al publicar, Comunidad', () => {
    expect(quien(actividadEstudio(canal([], { semanas: [{ id: 's', estado: 'borrador' }] }), null, AHORA), 'coordinador').estado).toBe('ayuda');
    for (const estado of ['dudoso', 'fallo']) {
      const a = actividadEstudio(canal([pieza('programado', { publicacion: { youtube: { estado: 'publicado' }, tiktok: { estado } } })]), null, AHORA);
      expect(quien(a, 'comunidad')).toMatchObject({ estado: 'ayuda' });
      expect(quien(a, 'comunidad').actividad).toMatch(/tiktok/i);
    }
  });

  it('quien trabaja no pierde lo que tiene pendiente de Dani: la ayuda manda', () => {
    const a = actividadEstudio(canal([pieza('guion_borrador')]), progreso('guion'), AHORA);
    expect(quien(a, 'guion').estado).toBe('ayuda');
  });

  it('la barra avanza con los pasos del vídeo', () => {
    const p = (paso: string) => actividadEstudio(canal([pieza('generando')]), progreso(paso), AHORA).progreso;
    expect(p('voz')).toBeGreaterThan(0);
    expect(p('voz')).toBeLessThan(p('video'));
    expect(p('video')).toBeLessThan(p('montaje'));
    expect(p('montaje')).toBeLessThan(100);
  });
});

describe('lector de los archivos de videos-redes', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'estudio-'));
    mkdirSync(join(dir, 'datos'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const escribir = (n: string, t: string) => writeFileSync(join(dir, 'datos', n), t);

  it('avisa solo cuando cambia algo y nunca escribe', () => {
    const f = new FuenteEstudio(dir, () => AHORA);
    let avisos = 0;
    f.alCambiar(() => avisos++);
    f.mirar();
    expect(avisos).toBe(0);
    escribir('canal.json', JSON.stringify(canal([pieza('video_listo')])));
    f.mirar();
    f.mirar();
    expect(avisos).toBe(1);
    expect(quien(f.actividad(), 'sonido').estado).toBe('ayuda');
    expect(readdirSync(join(dir, 'datos'))).toEqual(['canal.json']);
    expect(JSON.parse(readFileSync(join(dir, 'datos', 'canal.json'), 'utf8')).piezas[0].estado).toBe('video_listo');
  });

  it('con el archivo a medio escribir conserva lo último que leyó bien', () => {
    const f = new FuenteEstudio(dir, () => AHORA);
    escribir('canal.json', JSON.stringify(canal([pieza('video_listo')])));
    f.mirar();
    escribir('canal.json', '{"version": 1, "piezas": [');
    f.mirar();
    expect(quien(f.actividad(), 'sonido').estado).toBe('ayuda');
  });
});

describe('registro del piso 4', () => {
  it('está operativo, en la carpeta de los vídeos, y no acepta encargos delegados', () => {
    const p = registroPlantas({ OFICINA_ESTUDIO_DIR: 'C:/Videos' }).find((x) => x.numero === 4)!;
    expect(p).toMatchObject({ id: 'estudio-video', nombre: 'Estudio de vídeo', cwd: 'C:/Videos', operativa: true, soloChat: true });
    expect(p.equipoBase).toHaveLength(6);
    const r = resolverPlanta('dile al estudio de vídeo que apruebe el guion')!;
    expect(r).toMatchObject({ planta: 'estudio-video', numero: 4, operativa: false });
    expect(r.mensaje).toContain('sección Vídeos');
  });
});

describe('dibujo del piso', () => {
  it('tiene un sitio, y solo uno, para cada personita del equipo', () => {
    const sitios = CAPAS.flatMap((c) => (typeof c === 'string' ? [] : [c.id]));
    expect([...sitios].sort()).toEqual(ESTUDIO_TEAM.map((w) => w.id).sort());
  });
});

describe('avisos a Dani', () => {
  const foto = (...piezas: unknown[]) => ({ floors: [{ id: 'estudio-video', numero: 4, nombre: 'Estudio de vídeo', enObras: false, mode: 'ligero' as const, chat: null, actividad: actividadEstudio(canal(piezas), null, AHORA) }] });
  const a = pieza('guion_borrador');
  const b = pieza('video_listo', { id: 'p2', titulo: 'Pedido 31' });

  // Dani, 2026-12-23: lo que hay que aprobar se ve solo en businessOS.
  it('lo que hay que aprobar no avisa en Atlas ni por Telegram', () => {
    expect(detectarAvisos(foto(), foto(a, b, pieza('elegir_idea', { id: 'p3' })))).toEqual([]);
    expect(agentesDeOficina(foto(a, b) as never)).toEqual([]);
  });

  it('un fallo de verdad sí avisa, una vez y sin mezclarlo con lo que hay que aprobar', () => {
    const roto = pieza('programado', { id: 'p4', titulo: 'Leo', publicacion: { tiktok: { estado: 'fallo' } } });
    const uno = detectarAvisos(foto(a), foto(a, b, roto, pieza('error', { id: 'p5', titulo: 'Colas' })));
    expect(uno).toHaveLength(1);
    expect(uno[0]).toMatchObject({ tipo: 'ayuda', piso: 4, demo: false });
    expect(uno[0]!.texto).toMatch(/No se pudo publicar «Leo» en TikTok/);
    expect(uno[0]!.texto).toContain('Se ha parado «Colas»');
    expect(uno[0]!.texto).not.toMatch(/aprueba/i);
    expect(detectarAvisos(foto(a, roto), foto(a, roto))).toEqual([]);
    expect(detectarAvisos(null, foto(roto))).toEqual([]);
    expect(agentesDeOficina(foto(a, roto) as never).map((w) => w.id)).toEqual(['oficina:estudio-video:comunidad']);
  });

  const permiso = { id: 'x', summary: 'Quiere leer un archivo', at: AHORA.toISOString() };
  const conPermiso = (f: ReturnType<typeof foto>) => ({ floors: [{ ...f.floors[0]!, chat: { pending: [permiso], messages: [], status: 'idle' } }] }) as never;

  it('un permiso del chat avisa aunque ya hubiera vídeos por aprobar', () => {
    const r = detectarAvisos(foto(b), conPermiso(foto(b)));
    expect(r.map((x) => x.texto)).toEqual(['Estudio de vídeo necesita tu ayuda: hay un permiso esperando en el chat del piso.']);
    expect(detectarAvisos(conPermiso(foto(b)), conPermiso(foto(b)))).toEqual([]);
  });

  it('un fallo avisa aunque haya un permiso esperando, y una sola vez', () => {
    const roto = pieza('error', { id: 'p5', titulo: 'Colas' });
    const r = detectarAvisos(conPermiso(foto(b)), conPermiso(foto(b, roto)));
    expect(r.map((x) => x.texto)).toEqual(['Estudio de vídeo: Se ha parado «Colas». En la sección Vídeos del dashboard.']);
    expect(detectarAvisos(conPermiso(foto(b, roto)), foto(b, roto))).toEqual([]);
  });

  it('con muchos fallos o con títulos repetidos no se pierde ni se repite ninguno', () => {
    const rotos = Array.from({ length: 8 }, (_, i) => pieza('error', { id: `r${i}`, titulo: i < 2 ? 'Igual' : `V${i}` }));
    expect(detectarAvisos(foto(...rotos), foto(...rotos.slice(0, 7)))).toEqual([]);
    expect(detectarAvisos(foto(rotos[0]), foto(rotos[0], rotos[1]))).toHaveLength(1);
  });

  it('en Subagentes sale el fallo, no la aprobación que tenga delante', () => {
    const f = foto(pieza('error', { titulo: 'Colas' }));
    f.floors[0]!.actividad = actividadEstudio(canal([pieza('error', { titulo: 'Colas' })], { semanas: [{ id: 's', estado: 'borrador' }] }), null, AHORA);
    expect(agentesDeOficina(f as never).map((w) => w.task)).toEqual(['Estudio de vídeo · Se ha parado «Colas»']);
  });

  it('si Dani pregunta a Atlas, el piso solo «necesita ayuda» por un fallo o un permiso', () => {
    expect(motivoAyuda(foto(a, b).floors[0] as never)).toBeNull();
    expect(motivoAyuda(foto(pieza('error', { titulo: 'Colas' })).floors[0] as never)).toBe('Se ha parado «Colas»');
  });
});
