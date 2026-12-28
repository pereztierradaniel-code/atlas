import { describe, expect, it } from 'vitest';
import type { FloorActivity, OfficeAgent, OfficeTask, OfficeWorker } from '../src/shared/oficina';
import { ActividadEquipo } from '../src/server/oficina/actividad-equipo';
import { FloorActivityMachine } from '../src/server/oficina/activity';
import { STARTUP_TEAM } from '../src/server/oficina/floors';
import { centroDeControl, detallesAgente, lineasHistorial } from '../src/client/pages/oficina/interfaz';
import { MAX_MESAS_EXTRA, MUEBLES, SITIOS, colocar, huella, mesasExtra, mesasExtraNecesarias, sillasExtra, solapan, dentro, room } from '../src/client/pages/oficina/plano';
import { gesto } from '../src/client/pages/oficina/gestos';

const CADENA = ['buscador', 'clientes', 'viabilidad', 'critico'];
let reloj = Date.parse('2026-11-21T10:00:00Z');
const now = () => new Date(reloj);
const avanza = (ms: number) => void (reloj += ms);

const tarea = (estado: OfficeTask['estado'] = 'ejecutando'): OfficeTask => ({
  id: 't1', planta: 'startup', origen: 'atlas', instruccion: 'Investiga el mercado de las patatas', textoOriginal: null, idemKey: 'k', estado,
  modeloCoordinador: null, tokens: 0, topeTokens: null, resumen: null, nota: null, web: null, error: null, checkpoint: null, atlasAvisado: false,
  createdAt: '', startedAt: null, endedAt: null,
});
const agente = (id: string, estado: OfficeAgent['estado'], extra: Partial<OfficeAgent> = {}): OfficeAgent => ({
  id, tareaId: 't1', rol: `rol-${id}`, puesto: `Puesto ${id}`, modelo: 'claude-haiku', skill: null, estado, dependeDe: [], instruccion: '', resultado: null,
  tokensIn: 10, tokensOut: 5, coste: 0, revisiones: 0, error: null, createdAt: '', startedAt: null, endedAt: null, ...extra,
});

const setup = () => {
  reloj = Date.parse('2026-11-21T10:00:00Z');
  const eq = new ActividadEquipo({ fijos: CADENA, now, nombreCoordinador: 'Coordinador' });
  const maq = new FloorActivityMachine(STARTUP_TEAM, CADENA, now);
  const ver = (): FloorActivity => eq.aplicar(maq.snapshot());
  const quien = (id: string): OfficeWorker => ver().workers.find((w) => w.id === id)!;
  return { eq, maq, ver, quien };
};

describe('actividad del equipo en modo coordinador', () => {
  it('sin tareas devuelve el estado de la máquina tal cual', () => {
    const { eq, maq } = setup();
    const base = maq.snapshot();
    expect(eq.aplicar(base)).toBe(base);
  });

  it('al planificar, el coordinador va a la sala de reuniones; al entregar, al archivador', () => {
    const { eq, ver, quien } = setup();
    eq.tarea(tarea());
    expect(ver().tarea).toBe('investigacion');
    expect(quien('coordinador')).toMatchObject({ sala: 'reuniones', estado: 'trabajando' });
    eq.evento({ k: 'tools', parent: null, uses: [{ id: 'x', name: 'mcp__oficina__lanzar_equipo', input: {} }] });
    expect(quien('coordinador')).toMatchObject({ sala: 'principal', estado: 'esperando' });
    eq.evento({ k: 'tools', parent: null, uses: [{ id: 'y', name: 'mcp__oficina__entregar_resultado', input: {} }] });
    expect(quien('coordinador')).toMatchObject({ sala: 'archivador', estado: 'trabajando' });
  });

  it('cada agente toma una fija libre en orden, con su rol como puesto y en la sala principal', () => {
    const { eq, quien } = setup();
    eq.tarea(tarea());
    eq.agente(agente('a1', 'ejecutando'));
    eq.agente(agente('a2', 'esperando'));
    expect(quien('buscador')).toMatchObject({ puesto: 'Puesto a1', sala: 'principal', estado: 'trabajando', tipo: 'fijo', agenteId: 'a1', tokens: 15, modelo: 'claude-haiku' });
    expect(quien('clientes')).toMatchObject({ puesto: 'Puesto a2', sala: 'principal', estado: 'esperando' });
    expect(quien('viabilidad')).toMatchObject({ sala: 'fumadores', estado: 'descansando' });
  });

  it('el gesto sale de la herramienta: leer papel o teclear', () => {
    const { eq, quien } = setup();
    eq.tarea(tarea());
    eq.agente(agente('a1', 'ejecutando'));
    eq.herramienta('a1', { id: 'h', name: 'WebFetch', input: { url: 'https://www.ine.es/x' } });
    expect(gesto(quien('buscador'), { pose: 'sentado', andando: false, zona: 'principal' })).toBe('lee');
    eq.herramienta('a1', { id: 'h2', name: 'WebSearch', input: { query: 'patatas' } });
    expect(gesto(quien('buscador'), { pose: 'sentado', andando: false, zona: 'principal' })).toBe('teclea');
    expect(quien('buscador').acciones).toHaveLength(2);
  });

  it('sin fijas libres sale una dinámica con aspecto propio y mesa extra', () => {
    const { eq, ver } = setup();
    eq.tarea(tarea());
    for (let i = 1; i <= 5; i++) eq.agente(agente(`a${i}`, 'ejecutando'));
    const dinamica = ver().workers.find((w) => w.tipo === 'dinamico')!;
    expect(dinamica).toMatchObject({ id: 'dyn-a5', temporal: true, sala: 'principal', puesto: 'Puesto a5' });
    const c = colocar(ver().workers).find((x) => x.worker.id === 'dyn-a5')!;
    expect(c.pose).toBe('sentado');
    expect(mesasExtraNecesarias(ver().workers)).toBe(1);
  });

  it('terminado: se queda 20 s y luego la fija vuelve a fumadores y la dinámica sale', () => {
    const { eq, ver, quien } = setup();
    eq.tarea(tarea());
    for (let i = 1; i <= 5; i++) eq.agente(agente(`a${i}`, 'ejecutando'));
    eq.agente(agente('a1', 'terminado', { resultado: 'ok' }));
    eq.agente(agente('a5', 'terminado'));
    expect(quien('buscador')).toMatchObject({ estado: 'terminado', sala: 'principal' });
    avanza(19_000);
    expect(quien('buscador').estado).toBe('terminado');
    avanza(2_000);
    expect(quien('buscador')).toMatchObject({ sala: 'fumadores', estado: 'descansando', puesto: 'Buscador de oportunidades' });
    expect(ver().workers.some((w) => w.id === 'dyn-a5')).toBe(false);
  });

  it('error: indicador rojo hasta que se cierra la tarea y pasan 20 s', () => {
    const { eq, quien } = setup();
    eq.tarea(tarea());
    eq.agente(agente('a1', 'fallido', { error: 'sin cuota' }));
    avanza(60_000);
    expect(quien('buscador')).toMatchObject({ estado: 'error', sala: 'principal' });
    expect(quien('buscador').actividad).toContain('sin cuota');
    expect(gesto(quien('buscador'), { pose: 'sentado', andando: false, zona: 'principal' })).toBe('quieto');
    eq.tarea(tarea('fallida'));
    expect(quien('coordinador').estado).toBe('error');
    avanza(21_000);
    expect(quien('buscador').estado).toBe('descansando');
  });

  it('tarea terminada: el coordinador se queda en el archivador 20 s y luego descansa', () => {
    const { eq, ver, quien } = setup();
    eq.tarea(tarea());
    eq.agente(agente('a1', 'terminado'));
    eq.tarea(tarea('terminada'));
    expect(quien('coordinador')).toMatchObject({ sala: 'archivador', estado: 'terminado' });
    expect(ver().progreso).toBe(100);
    avanza(21_000);
    expect(ver().tarea).toBeNull();
    expect(quien('coordinador')).toMatchObject({ sala: 'fumadores', estado: 'descansando' });
  });

  it('una skill con subagentes crea personitas temporales; otra skill lleva insignia', () => {
    const { eq, ver, quien } = setup();
    eq.evento({ k: 'tools', parent: null, uses: [{ id: 's', name: 'Skill', input: { skill: 'mi-skill' } }] });
    expect(quien('coordinador').skill).toBe('mi-skill');
    eq.evento({ k: 'tools', parent: null, uses: [{ id: 'g1', name: 'Agent', input: { description: 'Crítico: revisa' } }] });
    const t = ver().workers.filter((w) => w.tipo === 'skill');
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ temporal: true, sala: 'reuniones', skill: 'mi-skill' });
    eq.evento({ k: 'end', ok: true });
    expect(ver().workers.filter((w) => w.tipo === 'skill')).toHaveLength(0);
  });

  it('no toca la máquina de skills: con una skill de la máquina en marcha, manda la máquina', () => {
    const { eq, maq, ver } = setup();
    maq.apply({ k: 'tools', parent: null, uses: [{ id: 's', name: 'Skill', input: { skill: 'roast-room' } }] });
    eq.tarea(tarea());
    const base = maq.snapshot();
    expect(ver().tarea).toBe('roast-room');
    expect(ver().workers).toHaveLength(base.workers.length);
  });
});

describe('interfaz: mesas extra, error y detalles', () => {
  it('las mesas extra caben en la sala principal sin pisar muebles ni sitios', () => {
    const r = room('principal');
    const cosas = [...MUEBLES.principal, ...sillasExtra(MAX_MESAS_EXTRA)];
    for (const mesa of mesasExtra(MAX_MESAS_EXTRA)) {
      expect(dentro(mesa, r), mesa.id).toBe(true);
      for (const c of cosas) if (c.id !== mesa.id && !c.id.startsWith('silla-extra')) expect(solapan(mesa, c), `${mesa.id}/${c.id}`).toBe(false);
    }
    for (const s of SITIOS.principal) for (const c of [...mesasExtra(MAX_MESAS_EXTRA), ...sillasExtra(MAX_MESAS_EXTRA)]) expect(solapan(huella(s), c)).toBe(false);
    expect(mesasExtra(0)).toHaveLength(0);
    expect(mesasExtra(99)).toHaveLength(MAX_MESAS_EXTRA);
  });

  it('el centro de control cuenta los errores', () => {
    const { eq, ver } = setup();
    eq.tarea(tarea());
    eq.agente(agente('a1', 'fallido'));
    const fila = centroDeControl({ floors: [{ id: 'startup', numero: 1, nombre: 'Investigación', enObras: false, mode: 'ligero', chat: null, actividad: ver() }] })[0]!;
    expect(fila.cuenta.error).toBe(1);
    expect(fila.trabajadores[0]!.estado).toBe('error');
  });

  it('detalles del agente: solo salen las filas con dato', () => {
    const w = { modelo: 'or:auto', tokens: 1234, rol: 'buscador', tipo: 'dinamico' } as OfficeWorker;
    expect(detallesAgente(w).map(([k]) => k)).toEqual(['Tipo', 'Modelo', 'Función', 'Tokens']);
    expect(detallesAgente({} as OfficeWorker)).toEqual([]);
    expect(lineasHistorial({ eventos: [{ id: 1, tareaId: 't', agenteId: 'a', tipo: 'estado:ejecutando', texto: '', at: '2026-11-21T10:00:05Z' }, { id: 2, tareaId: 't', agenteId: 'a', tipo: 'x', texto: 'Lee una web', at: 'raro' }] })[0]).toEqual({ hora: '', texto: 'Lee una web' });
  });
});
