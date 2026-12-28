import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { OfficeWorker } from '../src/shared/oficina';
import { FloorActivityMachine, ROAST_SEATS } from '../src/server/oficina/activity';
import { DemoPlayer, readRecording, Recorder, sampleIdeasNegocio } from '../src/server/oficina/demo';
import { describeAction, forRecording, roleOf, toOfficeEvent, type OfficeEvent } from '../src/server/oficina/events';
import { STARTUP_TEAM } from '../src/server/oficina/floors';

const CADENA = ['buscador', 'clientes', 'viabilidad', 'critico'];
const machine = () => new FloorActivityMachine(STARTUP_TEAM, CADENA, () => new Date('2026-11-12T10:00:00Z'));
const who = (m: FloorActivityMachine, id: string): OfficeWorker => m.snapshot().workers.find((w) => w.id === id)!;
const tools = (parent: string | null, ...uses: [string, string, Record<string, string>?][]): OfficeEvent => ({
  k: 'tools',
  parent,
  uses: uses.map(([id, name, input = {}]) => ({ id, name, input })),
});
const results = (...ids: string[]): OfficeEvent => ({ k: 'results', parent: null, ids });

describe('traductor de eventos', () => {
  it('reduce un encargo a lo mínimo: rol sí, prompt no', () => {
    const msg = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'text', text: 'Lanzo al buscador' },
          { type: 'tool_use', id: 'a1', name: 'Agent', input: { description: 'Paso 1', subagent_type: 'general-purpose', prompt: '[oficina:rol=buscador]\nCONTEXTO DEL GRUPO: socios Ana y Luis, 5.000 €' } },
        ],
      },
    } as unknown as SDKMessage;
    const ev = toOfficeEvent(msg);
    expect(ev).toEqual({ k: 'tools', parent: null, uses: [{ id: 'a1', name: 'Agent', input: { description: 'Paso 1', subagent_type: 'general-purpose', rol: 'buscador' } }] });
    expect(JSON.stringify(ev)).not.toContain('5.000');
  });

  it('convierte resultados de herramientas y el fin del turno', () => {
    const user = { type: 'user', parent_tool_use_id: 'a1', message: { content: [{ type: 'tool_result', tool_use_id: 't9', content: 'secreto' }] } };
    expect(toOfficeEvent(user as unknown as SDKMessage)).toEqual({ k: 'results', parent: 'a1', ids: ['t9'] });
    expect(toOfficeEvent({ type: 'result', subtype: 'success' } as unknown as SDKMessage)).toEqual({ k: 'end', ok: true });
    expect(toOfficeEvent({ type: 'result', subtype: 'error_during_execution' } as unknown as SDKMessage)).toEqual({ k: 'end', ok: false });
    expect(toOfficeEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'hola' }] } } as unknown as SDKMessage)).toBeNull();
  });

  it('sin etiqueta, saca el rol de las palabras clave', () => {
    expect(roleOf('Analista de viabilidad', '')).toBe('viabilidad');
    expect(roleOf('Revisor crítico', '')).toBe('critico');
    expect(roleOf('Explorar el código', 'mira src/')).toBeUndefined();
  });

  it('describe las acciones en lenguaje sencillo y nunca muestra comandos', () => {
    expect(describeAction({ id: '1', name: 'WebSearch', input: { query: 'peluquerías Madrid' } })).toBe('Busca en Internet: «peluquerías Madrid»');
    expect(describeAction({ id: '1', name: 'WebFetch', input: { url: 'https://www.ine.es/x' } })).toBe('Lee la página ine.es');
    expect(describeAction({ id: '1', name: 'Bash', input: {} })).toBe('Ejecuta un comando');
    expect(describeAction({ id: '1', name: 'mcp__claude-mem_mcp-search__search', input: {} })).toBe('Usa search');
  });
});

describe('máquina de estados del piso', () => {
  it('en reposo, todos están en fumadores descansando', () => {
    const s = machine().snapshot();
    expect(s.tarea).toBeNull();
    expect(s.workers.every((w) => w.sala === 'fumadores' && w.estado === 'descansando')).toBe(true);
  });

  it('ideas-negocio: el del turno teclea, los demás esperan, y el progreso sube 20/40/60/80/100', () => {
    const m = machine();
    m.apply(tools(null, ['s', 'Skill', { skill: 'ideas-negocio' }]));
    expect(m.snapshot().workers.every((w) => w.sala === 'principal')).toBe(true);

    const progress: number[] = [];
    for (const rol of CADENA) {
      m.apply(tools(null, [`a-${rol}`, 'Agent', { description: rol, rol }]));
      expect(who(m, rol)).toMatchObject({ estado: 'trabajando', sala: 'principal' });
      for (const other of CADENA.filter((r) => r !== rol)) expect(['esperando', 'terminado']).toContain(who(m, other).estado);
      m.apply(tools(`a-${rol}`, [`w-${rol}`, 'WebSearch', { query: `datos de ${rol}` }]));
      expect(who(m, rol).acciones.at(-1)).toBe(`Busca en Internet: «datos de ${rol}»`);
      m.apply(results(`a-${rol}`));
      expect(who(m, rol).estado).toBe('terminado');
      progress.push(m.snapshot().progreso);
    }
    expect(progress).toEqual([20, 40, 60, 80]);

    m.apply(tools(null, ['a-coord', 'Agent', { description: 'Coordinador', rol: 'coordinador' }]));
    expect(m.snapshot().workers.every((w) => w.sala === 'reuniones')).toBe(true);
    m.apply(results('a-coord'));
    m.apply(tools(null, ['w', 'Write', { file_path: 'C:/Inv/informes/2026-11-12 Ideas.md' }]));
    expect(who(m, 'coordinador').sala).toBe('archivador');
    m.apply({ k: 'end', ok: true });
    expect(m.snapshot()).toMatchObject({ progreso: 100, fase: 'Terminado' });
    expect(who(m, 'coordinador')).toMatchObject({ sala: 'archivador', estado: 'terminado' });
  });

  it('si falta la etiqueta de rol, sigue el orden de la cadena', () => {
    const m = machine();
    m.apply(tools(null, ['s', 'Skill', { skill: 'ideas-negocio' }]));
    m.apply(tools(null, ['a1', 'Agent', { description: 'Investigar' }]));
    expect(who(m, 'buscador').estado).toBe('trabajando');
    m.apply(results('a1'));
    m.apply(tools(null, ['a2', 'Agent', { description: 'Investigar más' }]));
    expect(who(m, 'clientes').estado).toBe('trabajando');
  });

  it('un subagente suelto fuera de una tarea no mueve a nadie', () => {
    const m = machine();
    m.apply(tools(null, ['a1', 'Agent', { description: 'Explorar el código' }]));
    expect(m.snapshot().tarea).toBeNull();
    expect(who(m, 'buscador').sala).toBe('fumadores');
  });

  it('las preguntas a Dani y el fin de turno a medias se ven como «necesita ayuda»', () => {
    const m = machine();
    m.apply(tools(null, ['s', 'Skill', { skill: 'ideas-negocio' }], ['q', 'AskUserQuestion']));
    expect(who(m, 'coordinador').estado).toBe('ayuda');
    m.apply(results('q'));
    expect(who(m, 'coordinador').estado).toBe('trabajando');
    m.apply({ k: 'end', ok: true });
    expect(who(m, 'coordinador').estado).toBe('ayuda');
    m.apply(tools(null, ['r', 'Read', { file_path: 'contexto.md' }]));
    expect(who(m, 'coordinador').estado).toBe('trabajando');
  });

  it('un permiso pendiente pone «!» a la personita que lo pidió', () => {
    const m = machine();
    m.apply(tools(null, ['s', 'Skill', { skill: 'ideas-negocio' }], ['a1', 'Agent', { rol: 'buscador' }]));
    m.apply(tools('a1', ['b1', 'Bash']));
    expect(m.setPending(['b1'])).toBe(true);
    expect(who(m, 'buscador')).toMatchObject({ alerta: true, estado: 'ayuda' });
    expect(who(m, 'coordinador').alerta).toBe(false);
    m.setPending([]);
    expect(who(m, 'buscador')).toMatchObject({ alerta: false, estado: 'trabajando' });
    m.setPending([undefined]);
    expect(who(m, 'coordinador').alerta).toBe(true);
  });

  it('roast-room: 7 personas en la sala de reuniones que desaparecen al acabar', () => {
    const m = machine();
    m.apply(tools(null, ['s', 'Skill', { skill: 'roast-room' }]));
    let temps = m.snapshot().workers.filter((w) => w.temporal);
    expect(temps).toHaveLength(ROAST_SEATS);
    expect(temps.every((w) => w.sala === 'reuniones')).toBe(true);
    expect(new Set(temps.map((w) => JSON.stringify(w.aspecto))).size).toBeGreaterThan(1);
    m.apply(tools(null, ['a1', 'Agent', { description: 'El escéptico: opina sobre el precio' }]));
    temps = m.snapshot().workers.filter((w) => w.temporal);
    expect(temps[0]).toMatchObject({ nombre: 'El escéptico', estado: 'trabajando' });
    m.apply(results('a1'));
    m.apply({ k: 'end', ok: true });
    expect(m.snapshot().workers.some((w) => w.temporal)).toBe(false);
    expect(who(m, 'coordinador')).toMatchObject({ sala: 'archivador', estado: 'terminado' });
    expect(m.snapshot().progreso).toBe(100);
  });

  it('founder: el coordinador va al ordenador potente y los demás a fumadores', () => {
    const m = machine();
    m.apply(tools(null, ['s', 'Skill', { skill: 'ideas-negocio' }]));
    m.apply(tools(null, ['f', 'Skill', { skill: 'founder:validate-idea' }]));
    expect(m.snapshot().tarea).toBe('founder');
    expect(who(m, 'coordinador').sala).toBe('ordenador');
    expect(CADENA.every((r) => who(m, r).sala === 'fumadores')).toBe(true);
    m.apply(tools(null, ['a', 'Agent', { description: 'comprador 1', rol: 'buscador' }]));
    expect(who(m, 'buscador').sala).toBe('fumadores');
    m.apply({ k: 'end', ok: true });
    expect(m.snapshot().progreso).toBe(100);
    expect(who(m, 'coordinador')).toMatchObject({ sala: 'ordenador', estado: 'terminado' });
  });

  it('las grabaciones no guardan búsquedas, rutas completas ni direcciones', () => {
    const ev = forRecording(
      tools('a1', ['w', 'WebSearch', { query: 'socios Ana y Luis Getafe' }], ['f', 'WebFetch', { url: 'https://www.ine.es/ruta?q=Getafe' }], ['r', 'Write', { file_path: 'C:\\Users\\usuario\\Documents\\Investigaciones\\informes\\x.md' }]),
    );
    const raw = JSON.stringify(ev);
    expect(raw).not.toContain('Getafe');
    expect(raw).not.toContain('perez');
    expect(raw).toContain('informes/x.md');
  });

  it('la grabación de ejemplo recorre la tarea entera hasta el 100 %', () => {
    const m = machine();
    const steps = sampleIdeasNegocio();
    expect(steps.map((s) => s.t)).toEqual([...steps.map((s) => s.t)].sort((a, b) => a - b));
    for (const s of steps) m.apply(s.ev);
    expect(m.snapshot()).toMatchObject({ tarea: 'ideas-negocio', progreso: 100 });
  });
});

describe('grabación y demostración', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'oficina-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.useRealTimers();
  });

  it('graba los eventos en un .jsonl y se pueden volver a leer', () => {
    let now = Date.parse('2026-11-12T10:00:00Z');
    const r = new Recorder(dir, () => new Date(now));
    r.begin('startup');
    now += 1500;
    r.write('startup', { k: 'end', ok: true });
    const [file] = readdirSync(dir);
    expect(file).toMatch(/^startup-.*\.jsonl$/);
    expect(readRecording(join(dir, file!))).toEqual([{ t: 1500, ev: { k: 'end', ok: true } }]);
    expect(readFileSync(join(dir, file!), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('el reproductor respeta la velocidad y avisa al acabar', () => {
    vi.useFakeTimers();
    const seen: OfficeEvent[] = [];
    let done = false;
    const p = new DemoPlayer([{ t: 1000, ev: { k: 'end', ok: true } }], (e) => seen.push(e), () => (done = true));
    p.play(10);
    vi.advanceTimersByTime(99);
    expect(seen).toHaveLength(0);
    vi.advanceTimersByTime(2);
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(60);
    expect(done).toBe(true);
  });
});
