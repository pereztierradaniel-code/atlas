// «Llámame»: avisos con timbre de Telegram. Nada llama de verdad: el timbre y Telegram son simulados.

import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { crearTimbre, TEXTO_TIMBRE } from '../src/server/llamadas/callmebot';
import { Llamadas } from '../src/server/llamadas/servicio';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { TaskBus } from '../src/server/oficina/tareas/bus';
import { montar as montarMotor, reservaFalsa } from './motor-openrouter-falso';

const MIN = 60_000;

/** Reloj: 24-12-2026 a las 18:00 en Madrid. */
function montar(o: { timbre?: boolean; fallaTimbre?: boolean } = {}) {
  let t = Date.parse('2026-12-24T17:00:00Z');
  const ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => new Date(t) });
  ctx.kv.set('settings', { timeZone: 'Europe/Madrid' });
  const escritos: string[] = [];
  const red = { caida: false };
  let timbres = 0;
  const bus = new TaskBus(new TaskStore(ctx.db, () => ctx.now()));
  const crear = () =>
    new Llamadas(ctx, {
      escribir: async (s) => {
        if (red.caida) throw new Error('sin red');
        escritos.push(s);
      },
      sonar:
        o.timbre === false
          ? null
          : async () => {
              timbres++;
              if (o.fallaTimbre) throw new Error('caído');
            },
      tareas: bus.store,
      log: () => undefined,
    });
  return { ctx, ll: crear(), crear, escritos, red, bus, timbres: () => timbres, pasar: (ms: number) => (t += ms) };
}

const tareaEn = (bus: TaskBus, id: string) => bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: `Investiga ${id}`, textoOriginal: id, mensajeId: id }).tarea;

describe('programar', () => {
  it('a una hora: confirma el momento exacto y suena una sola vez, con el motivo por escrito', async () => {
    const m = montar();
    expect(m.ll.programar({ hora: '19:00', motivo: 'sacar la lavadora' })).toContain('hoy a las 19:00');
    m.pasar(59 * MIN);
    await m.ll.revisar();
    expect(m.timbres()).toBe(0);
    m.pasar(MIN);
    await m.ll.revisar();
    await m.ll.revisar();
    expect(m.timbres()).toBe(1);
    expect(m.escritos).toHaveLength(1);
    expect(m.escritos[0]).toContain('sacar la lavadora');
  });

  it('una hora que ya pasó hoy, sin decir el día, es mañana', () => {
    expect(montar().ll.programar({ hora: '07:00', motivo: 'despertar' })).toContain('mañana a las 07:00');
  });

  it('en unos minutos', async () => {
    const m = montar();
    expect(m.ll.programar({ minutos: 20, motivo: 'x' })).toContain('hoy a las 18:20');
    m.pasar(20 * MIN);
    await m.ll.revisar();
    expect(m.timbres()).toBe(1);
  });

  it.each([
    [{ hora: '07:00', dia: 'hoy', motivo: 'x' }, /ya ha pasado/],
    [{ hora: '25:00', motivo: 'x' }, /HH:MM/],
    [{ hora: '10:00', dia: '2026-13-45', motivo: 'x' }, /día/],
    [{ hora: '10:00', dia: '2027-06-01', motivo: 'x' }, /30 días/],
    [{ minutos: 0, motivo: 'x' }, /minutos/],
    [{ motivo: 'x' }, /cuándo/],
    [{ hora: '20:00', motivo: ' ' }, /para qué/],
  ])('rechaza %j', async (p, error) => {
    const m = montar();
    expect(m.ll.programar(p)).toMatch(error);
    expect(m.ll.ver()).toMatch(/No hay llamadas/);
  });

  it('se puede ver y cancelar', async () => {
    const m = montar();
    m.ll.programar({ hora: '19:00', motivo: 'una' });
    m.ll.programar({ hora: '20:00', motivo: 'otra' });
    const id = /\[(\w+)\] hoy a las 19:00/.exec(m.ll.ver())![1]!;
    expect(m.ll.cancelar(id)).toMatch(/Canceladas: 1/);
    expect(m.ll.cancelar('nada')).toMatch(/No encuentro/);
    m.pasar(3 * 60 * MIN);
    expect(m.ll.ver()).not.toContain('una');
    m.ll.cancelar('todas');
    await m.ll.revisar();
    expect(m.timbres()).toBe(0);
  });
});

describe('fiabilidad', () => {
  it('sobrevive a un reinicio y no repite las que ya sonaron', async () => {
    const m = montar();
    m.ll.programar({ minutos: 5, motivo: 'x' });
    m.pasar(5 * MIN);
    const otra = m.crear();
    await otra.revisar();
    await m.crear().revisar();
    expect(m.timbres()).toBe(1);
  });

  it('si el PC estaba dormido y ya es tarde, solo escribe', async () => {
    const m = montar();
    m.ll.programar({ minutos: 5, motivo: 'pastilla' });
    m.pasar(60 * MIN);
    await m.ll.revisar();
    expect(m.timbres()).toBe(0);
    expect(m.escritos[0]).toMatch(/18:05.*pastilla/s);
  });

  it('sin red lo intenta en la siguiente revisión', async () => {
    const m = montar();
    m.ll.programar({ minutos: 5, motivo: 'x' });
    m.pasar(5 * MIN);
    m.red.caida = true;
    await m.ll.revisar();
    expect(m.timbres()).toBe(0);
    m.red.caida = false;
    await m.ll.revisar();
    expect(m.timbres()).toBe(1);
    expect(m.escritos).toHaveLength(1);
  });

  it('si el timbre falla o no está configurado, queda el mensaje escrito', async () => {
    const roto = montar({ fallaTimbre: true });
    roto.ll.programar({ minutos: 1, motivo: 'x' });
    roto.pasar(MIN);
    await roto.ll.revisar();
    await roto.ll.revisar();
    expect([roto.escritos.length, roto.timbres()]).toEqual([1, 1]);
    const sin = montar({ timbre: false });
    expect(sin.ll.programar({ minutos: 1, motivo: 'x' })).toMatch(/por escrito/);
    sin.pasar(MIN);
    await sin.ll.revisar();
    expect(sin.escritos).toHaveLength(1);
  });

  it('como mucho suena 10 veces al día; el resto va por escrito', async () => {
    const m = montar();
    for (let i = 0; i < 12; i++) {
      m.ll.programar({ minutos: 1, motivo: `n${i}` });
      m.pasar(MIN);
      await m.ll.revisar();
    }
    expect(m.timbres()).toBe(10);
    expect(m.escritos).toHaveLength(12);
  });
});

describe('cuando acabe una tarea', () => {
  it('con una sola tarea en marcha no hace falta decir cuál', async () => {
    const m = montar();
    const t = tareaEn(m.bus, 'agencias');
    expect(m.ll.programar({ al_terminar: 'tarea' })).toContain('agencias');
    await m.ll.revisar();
    expect(m.timbres()).toBe(0);
    m.bus.estadoTarea(t.id, 'terminada');
    await m.ll.revisar();
    expect(m.timbres()).toBe(1);
    expect(m.escritos[0]).toMatch(/terminada/);
  });

  it('sin tareas lo dice y con varias pregunta cuál', () => {
    const m = montar();
    expect(m.ll.programar({ al_terminar: 'tarea' })).toMatch(/ninguna tarea/);
    const a = tareaEn(m.bus, 'uno');
    tareaEn(m.bus, 'dos');
    const r = m.ll.programar({ al_terminar: 'tarea' });
    expect(r).toMatch(/cuál/);
    expect(r).toContain(a.id);
    expect(m.ll.programar({ al_terminar: a.id })).toContain('uno');
  });
});

describe('timbre de CallMeBot', () => {
  it('solo se activa con un nombre de usuario válido', () => {
    expect(crearTimbre({})).toBeNull();
    expect(crearTimbre({ ATLAS_LLAMADAS_USUARIO: '+34600000000' })).toBeNull();
    expect(crearTimbre({ ATLAS_LLAMADAS_USUARIO: '@a&user=otro' })).toBeNull();
  });

  it('manda siempre el mismo texto genérico, cifrado y al usuario fijo', async () => {
    const urls: URL[] = [];
    const timbre = crearTimbre({ ATLAS_LLAMADAS_USUARIO: 'dani_prueba' }, (async (u: string) => (urls.push(new URL(u)), new Response('ok'))) as unknown as typeof fetch)!;
    await timbre();
    expect(urls[0]!.protocol).toBe('https:');
    expect(urls[0]!.searchParams.get('user')).toBe('@dani_prueba');
    expect(urls[0]!.searchParams.get('text')).toBe(TEXTO_TIMBRE);
  });

  it('un rechazo del servicio es un fallo y no enseña el usuario', async () => {
    const timbre = crearTimbre({ ATLAS_LLAMADAS_USUARIO: '@dani_prueba' }, (async () => new Response('no', { status: 500 })) as unknown as typeof fetch)!;
    const e = await timbre().catch((x: Error) => x);
    expect(String(e)).toMatch(/500/);
    expect(String(e)).not.toContain('dani_prueba');
  });
});

describe('desde el chat', () => {
  it('Atlas programa la llamada sin tarjeta de permiso', async () => {
    const m = montar();
    const motor = montarMotor((_p, n) => (n === 0 ? { herramientas: [{ nombre: 'llamar_a_dani', args: { minutos: 20, motivo: 'lavadora' } }] } : { texto: 'Hecho.' }), { reserva: reservaFalsa().motor });
    motor.motor.linkLlamadas(m.ll);
    await motor.motor.send('llámame en 20 minutos para la lavadora');
    expect(motor.motor.state().pending).toEqual([]);
    expect(m.ll.ver()).toContain('lavadora');
    motor.motor.dispose();
  });
});
