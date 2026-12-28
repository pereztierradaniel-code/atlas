import { describe, it, expect } from 'vitest';
import { PREGUNTA_PLANTA, resolverPlanta } from '../src/server/atlas-motor/delegacion';
import { registroPlantas } from '../src/server/oficina/plantas/registro';
import { defaultFloors } from '../src/server/oficina/floors';

describe('resolverPlanta', () => {
  it('«piso de investigación» resuelve la planta startup', () => {
    const r = resolverPlanta('Dile al piso de investigación que investigue el mercado actual de las patatas y me realice un informe');
    expect(r).toEqual({ planta: 'startup', numero: 1, nombre: 'Investigación', operativa: true });
  });

  it('ignora mayúsculas y tildes', () => {
    for (const t of ['PLANTA DE INVESTIGACION, mira esto', 'que lo haga investigación', 'Piso 1: resume X', 'en la planta 1 por favor', 'pásalo a Start Up']) {
      expect(resolverPlanta(t)?.planta, t).toBe('startup');
    }
  });

  it('exige la palabra completa', () => {
    expect(resolverPlanta('Investigue el mercado actual de las patatas y me realice un informe')).toBeNull();
    expect(resolverPlanta('mira el piso 10')).toBeNull();
    expect(resolverPlanta('investigaciones de ayer')).toBeNull();
    expect(resolverPlanta('')).toBeNull();
  });

  it('sin planta no hay delegación (la pregunta es literal)', () => {
    expect(resolverPlanta('Investiga el mercado actual de las patatas y hazme un informe')).toBeNull();
    expect(PREGUNTA_PLANTA).toBe('¿A qué planta o departamento de la App Oficina quieres que delegue esta tarea?');
  });

  it('las plantas 2 y 3 se reconocen pero aún no están operativas', () => {
    const p2 = resolverPlanta('mándalo a tareas automatizadas');
    expect(p2).toMatchObject({ planta: 'piso-2', numero: 2, operativa: false });
    expect(p2!.mensaje).toContain('aún no está operativa');
    expect(resolverPlanta('piso 2, haz esto')).toMatchObject({ planta: 'piso-2', operativa: false });
    expect(resolverPlanta('que lo lleven las Rutinas')).toMatchObject({ planta: 'piso-3', operativa: false });
    expect(resolverPlanta('piso 3')!.mensaje).toContain('aún no está operativa');
    expect(resolverPlanta('piso 4')).toMatchObject({ planta: 'estudio-video', operativa: false });
    expect(resolverPlanta('piso 5')).toMatchObject({ planta: 'piso-5', operativa: false });
  });

  it('si nombra varias, gana la primera que aparece', () => {
    expect(resolverPlanta('dile a investigación que revise las rutinas de ejercicio')?.planta).toBe('startup');
    expect(resolverPlanta('piso 3 o piso 1')?.planta).toBe('piso-3');
  });
});

describe('registro de plantas', () => {
  it('piso 1 Investigación (id startup) operativa; 2 y 3 preparadas; 4 Estudio de vídeo; 5 en obras', () => {
    const r = registroPlantas({ OFICINA_STARTUP_DIR: 'C:/Inv' });
    expect(r.map((p) => [p.id, p.numero, p.operativa, p.preparada])).toEqual([
      ['startup', 1, true, false],
      ['piso-2', 2, false, true],
      ['piso-3', 3, false, true],
      ['estudio-video', 4, true, false],
      ['piso-5', 5, false, false],
    ]);
    expect(r[0]).toMatchObject({ nombre: 'Investigación', cwd: 'C:/Inv', modeloCoordinador: 'claude-opus-5-5' });
    expect(r[1]).toMatchObject({ nombre: 'Tareas automatizadas', modeloCoordinador: 'or:auto', segundoPlano: true, reanudarAuto: true });
    expect(registroPlantas({ OFICINA_INVESTIGACION_MODELO: 'claude-sonnet-5-5' })[0]!.modeloCoordinador).toBe('claude-sonnet-5-5');
  });

  it('los pisos salen del registro: el 1 mantiene id, triggers y equipo; los no operativos no tienen carpeta', () => {
    const f = defaultFloors({ OFICINA_STARTUP_DIR: 'C:/Inv' });
    expect(f[0]).toMatchObject({ id: 'startup', nombre: 'Investigación', cwd: 'C:/Inv', enObras: false, triggers: ['ideas-negocio', 'consejo-investigacion', 'roast-room', 'founder:', 'founder-'] });
    expect(f[0]!.equipo.map((w) => w.id)).toEqual(['coordinador', 'buscador', 'clientes', 'viabilidad', 'critico']);
    expect(f[1]).toMatchObject({ id: 'piso-2', nombre: 'Tareas automatizadas', enObras: true, cwd: null, preparada: true });
  });
});

// --- Delegación desde el motor OpenRouter (la planta la decide el servidor, nunca el modelo) ---

import { afterEach } from 'vitest';
import { idemKey } from '../src/server/oficina/tareas/almacen';
import { esperarTarjeta, montar, type Montaje } from './motor-openrouter-falso';

describe('delegar_a_planta en AtlasOpenRouterEngine', () => {
  let m: Montaje | null = null;
  afterEach(() => {
    m?.motor.dispose();
    m = null;
  });
  const PATATAS = 'investigue el mercado actual de las patatas y me realice un informe';
  const delega = (args: Record<string, unknown>) => (_p: unknown, n: number) =>
    n === 0 ? { herramientas: [{ nombre: 'delegar_a_planta', args }] } : { texto: 'Hecho: Investigación se pone con ello.' };

  // Sin verbo de encargo el mensaje va al modelo (los encargos directos están en atlas-motor-arreglos.test.ts).
  it('si el modelo delega, la planta sale del mensaje de Dani, saca la tarjeta y al aprobar crea la tarea con idem_key', async () => {
    m = montar(delega({ instruccion: PATATAS }));
    const texto = `¿Puede la planta de investigación ver si ${PATATAS}?`;
    const turno = m.motor.send(texto);
    const tarjeta = await esperarTarjeta(m.motor);
    expect(tarjeta.tool).toBe('delegar_a_planta');
    expect(tarjeta.summary).toBe(`Crear una tarea en Investigación (piso 1) para que trabaje en: «${PATATAS}»`);
    expect(m.encargos).toHaveLength(0);
    m.motor.answer(tarjeta.id, true);
    expect(await turno).toBe('Hecho: Investigación se pone con ello.');
    expect(m.encargos).toHaveLength(1);
    const e = m.encargos[0]!;
    const mensajeDani = m.motor.state().messages.find((x) => x.from === 'user')!;
    expect(e).toMatchObject({ planta: 'startup', instruccion: PATATAS, origen: 'atlas', textoOriginal: texto, mensajeId: mensajeDani.id });
    expect(e.idemKey).toBe(idemKey('startup', PATATAS, mensajeDani.id));
    const tareas = m.bus.store.tareas();
    expect(tareas).toHaveLength(1);
    expect(tareas[0]!.idemKey).toBe(e.idemKey);
    // La herramienta devolvió el id de la tarea al modelo.
    const resultado = m.peticiones[1]!.messages.find((x) => x.role === 'tool')!;
    expect(JSON.parse(resultado.content!)).toMatchObject({ ok: true, tareaId: tareas[0]!.id });
  });

  it('sin planta responde exactamente la pregunta y no crea ninguna tarea', async () => {
    m = montar(delega({ instruccion: 'investiga el mercado actual de las patatas y me realices un informe' }));
    const r = await m.motor.send('Investiga el mercado actual de las patatas y me realices un informe');
    expect(r).toBe(PREGUNTA_PLANTA);
    expect(m.motor.state().messages.at(-1)).toMatchObject({ from: 'atlas', text: PREGUNTA_PLANTA });
    expect(m.motor.state().pending).toHaveLength(0);
    expect(m.encargos).toHaveLength(0);
    expect(m.bus.store.tareas()).toHaveLength(0);
    expect(m.peticiones).toHaveLength(1);
  });

  it('aunque el modelo proponga una planta, si Dani no la nombró no se delega', async () => {
    m = montar(delega({ instruccion: 'investiga las patatas', planta: 'startup', piso: '1' }));
    const r = await m.motor.send('Investiga las patatas, porfa');
    expect(r).toBe(PREGUNTA_PLANTA);
    expect(m.encargos).toHaveLength(0);
  });

  it('la planta 2 responde «aún no está operativa» y no crea tarea', async () => {
    m = montar(delega({ instruccion: 'ordena mis descargas' }));
    const r = await m.motor.send('Pásale al piso 2 que ordene mis descargas');
    expect(r).toContain('aún no está operativa');
    expect(m.encargos).toHaveLength(0);
  });

  it('si Dani deniega la tarjeta no se crea la tarea', async () => {
    m = montar(delega({ instruccion: PATATAS }));
    const turno = m.motor.send(`Que la planta de investigación ${PATATAS}`);
    m.motor.answer((await esperarTarjeta(m.motor)).id, false);
    await turno;
    expect(m.encargos).toHaveLength(0);
    // «Que la planta…» es un encargo directo: la instrucción es el mensaje entero de Dani.
    expect(m.motor.state().messages.some((x) => x.text === `Denegado: Crear una tarea en Investigación (piso 1) para que trabaje en: «Que la planta de investigación ${PATATAS}»`)).toBe(true);
  });
});
