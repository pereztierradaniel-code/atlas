// Porcentaje de cada terminal (lista de tareas de Claude Code leída de su transcripción, sin gastar tokens),
// «solo falta el commit», la barra de tokens del plan y el reparto del panel derecho.

import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LectorProgreso, progresoDeTranscripcion, SeguidorTareas } from '../src/server/terminales/progreso';
import { leerUsoPlan } from '../src/server/terminales/tokens';
import { nivelUso, textoReinicio } from '../src/client/components/BarraTokens';
import { ALTO_MIN_PANE_PX, abrirEnPanel, MAX_PANEL, modoPanel } from '../src/client/pages/terminales/interfaz';

const todo = (todos: { content: string; status: string }[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'assistant', ...extra, message: { content: [{ type: 'tool_use', name: 'TodoWrite', input: { todos: todos.map((t) => ({ ...t, activeForm: t.content })) } }] } });
let nId = 0;
/** Llamada a Bash/PowerShell y su resultado (is_error = el comando falló). */
const bash = (command: string, name = 'Bash', error = false) => {
  const id = `toolu_${++nId}`;
  return [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: { command } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: 'x' }] } }),
  ].join('\n');
};
const tarea = (name: 'TaskCreate' | 'TaskUpdate', input: Record<string, unknown>) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });

describe('progreso de la lista de tareas de Claude', () => {
  it('sin lista de tareas no hay porcentaje', () => {
    expect(progresoDeTranscripcion([bash('ls'), '{"type":"user"}'].join('\n'))).toBeNull();
  });

  it('calcula completadas entre el total con la última TodoWrite', () => {
    const p = progresoDeTranscripcion([
      todo([{ content: 'Leer', status: 'in_progress' }, { content: 'Arreglar', status: 'pending' }]),
      todo([{ content: 'Leer', status: 'completed' }, { content: 'Arreglar', status: 'in_progress' }, { content: 'Probar', status: 'pending' }]),
    ].join('\n'));
    expect(p).toMatchObject({ total: 3, completadas: 1, porcentaje: 33, actual: 'Arreglar', soloFaltaCommit: false });
  });

  it('entiende el plan de Claude de escritorio (update_plan) y las tareas nuevas (TaskCreate/TaskUpdate)', () => {
    const plan = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__ccd_turn__update_plan', input: { items: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }] } }] } });
    expect(progresoDeTranscripcion(plan)).toMatchObject({ total: 2, completadas: 1, porcentaje: 50 });
    const nuevas = [
      tarea('TaskCreate', { subject: 'Uno' }),
      tarea('TaskCreate', { subject: 'Dos' }),
      tarea('TaskCreate', { subject: 'Tres' }),
      tarea('TaskUpdate', { taskId: '1', status: 'completed' }),
      tarea('TaskUpdate', { taskId: '3', status: 'deleted' }),
      tarea('TaskUpdate', { taskId: '2', status: 'in_progress' }),
    ].join('\n');
    expect(progresoDeTranscripcion(nuevas)).toMatchObject({ total: 2, completadas: 1, porcentaje: 50, actual: 'Dos' });
  });

  it('ignora líneas rotas y las de subagentes (sidechain)', () => {
    const p = progresoDeTranscripcion([
      '{roto',
      todo([{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }]),
      todo([{ content: 'Sub', status: 'pending' }], { isSidechain: true }),
    ].join('\n'));
    expect(p).toMatchObject({ total: 2, completadas: 1 });
  });

  it('soloFaltaCommit: todas hechas salvo la del commit', () => {
    const p = progresoDeTranscripcion(todo([{ content: 'Código', status: 'completed' }, { content: 'Hacer commit en la rama', status: 'pending' }]));
    expect(p).toMatchObject({ porcentaje: 50, soloFaltaCommit: true });
  });

  it('soloFaltaCommit: todas hechas y sin git commit; deja de estarlo al hacer el commit', () => {
    const lineas = [todo([{ content: 'A', status: 'pending' }]), bash('git commit -m "viejo"'), todo([{ content: 'A', status: 'completed' }])];
    // El commit de antes de empezar la lista no cuenta: la lista empezó después (0 completadas).
    const lineas2 = [bash('git commit -m "viejo"'), todo([{ content: 'A', status: 'pending' }]), todo([{ content: 'A', status: 'completed' }])];
    expect(progresoDeTranscripcion(lineas2.join('\n'))).toMatchObject({ porcentaje: 100, soloFaltaCommit: true });
    expect(progresoDeTranscripcion(lineas.join('\n'))).toMatchObject({ porcentaje: 100, soloFaltaCommit: false });
    expect(progresoDeTranscripcion([...lineas2, bash('git -C C:\\repo commit -am x', 'PowerShell')].join('\n'))).toMatchObject({ soloFaltaCommit: false });
  });

  it('un git commit que falla no cuenta como commit hecho', () => {
    const l = [todo([{ content: 'A', status: 'pending' }]), bash('git commit -m x', 'Bash', true), todo([{ content: 'A', status: 'completed' }])];
    expect(progresoDeTranscripcion(l.join('\n'))).toMatchObject({ soloFaltaCommit: true });
  });

  it('una tarea de commit ya completada cuenta como commit hecho', () => {
    expect(progresoDeTranscripcion(todo([{ content: 'A', status: 'completed' }, { content: 'Commit', status: 'completed' }]))).toMatchObject({ soloFaltaCommit: false });
  });

  it('el seguidor admite trozos que cortan una línea por la mitad', () => {
    const s = new SeguidorTareas();
    const linea = todo([{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }]) + '\n';
    s.alimentar(linea.slice(0, 20));
    expect(s.progreso()).toBeNull();
    s.alimentar(linea.slice(20));
    expect(s.progreso()).toMatchObject({ total: 2, completadas: 1 });
  });
});

describe('lector de transcripciones', () => {
  let dir: string;
  let ahora: number;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pos-progreso-'));
    ahora = 1_000_000;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('busca <id>.jsonl en las carpetas de proyectos y lee solo lo nuevo', () => {
    const id = '11111111-2222-3333-4444-555555555555';
    mkdirSync(join(dir, 'C--Users-x-Proyecto'));
    const archivo = join(dir, 'C--Users-x-Proyecto', `${id}.jsonl`);
    const l = new LectorProgreso({ carpeta: dir, ahora: () => ahora, cadaMs: 1000 });
    expect(l.de(id)).toBeNull(); // aún no existe
    writeFileSync(archivo, todo([{ content: 'A', status: 'pending' }, { content: 'B', status: 'pending' }]) + '\n');
    ahora += 500;
    expect(l.de(id)).toBeNull(); // no vuelve a buscar antes de tiempo
    ahora += 20_000;
    expect(l.de(id)).toMatchObject({ completadas: 0, total: 2 });
    appendFileSync(archivo, todo([{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }]) + '\n');
    ahora += 1500;
    expect(l.de(id)).toMatchObject({ completadas: 1, porcentaje: 50 });
  });

  it('lee como mucho un trozo por vuelta para no bloquear el servidor con historiales grandes', () => {
    const id = '11111111-2222-3333-4444-666666666666';
    mkdirSync(join(dir, 'P'));
    const relleno = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(500) } }) + '\n';
    writeFileSync(join(dir, 'P', `${id}.jsonl`), relleno.repeat(10) + todo([{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }]) + '\n');
    const l = new LectorProgreso({ carpeta: dir, ahora: () => ahora, cadaMs: 1000, maxPorVuelta: 2048 });
    expect(l.de(id)).toBeNull();
    let p = null;
    for (let i = 0; i < 10 && !p; i++) {
      ahora += 1500;
      p = l.de(id);
    }
    expect(p).toMatchObject({ porcentaje: 50 });
  });

  it('rechaza ids que no parecen un id de conversación (sin rutas)', () => {
    const l = new LectorProgreso({ carpeta: dir, ahora: () => ahora });
    expect(l.de('..\\..\\secreto')).toBeNull();
  });
});

describe('uso del plan (barra de tokens)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pos-limite-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('devuelve solo porcentajes y horas de reinicio', () => {
    const f = join(dir, 'limite.json');
    writeFileSync(f, JSON.stringify({ ts: 1795519720902, rate_limits: { five_hour: { used_percentage: 23.4, resets_at: 1795529400 }, seven_day: { used_percentage: 52, resets_at: 1795701600 } }, avisados: { x: 1 }, token: 'no' }));
    const u = leerUsoPlan(f, 1795519720902 + 1000);
    expect(u).toEqual({
      actualizado: new Date(1795519720902).toISOString(),
      cincoHoras: { porcentaje: 23, reinicio: new Date(1795529400 * 1000).toISOString() },
      sieteDias: { porcentaje: 52, reinicio: new Date(1795701600 * 1000).toISOString() },
    });
  });

  it('si la ventana ya se reinició, el porcentaje es desconocido; sin archivo o roto, null', () => {
    const f = join(dir, 'limite.json');
    writeFileSync(f, JSON.stringify({ ts: 1000, rate_limits: { five_hour: { used_percentage: 90, resets_at: 2 }, seven_day: { used_percentage: 'x' } } }));
    expect(leerUsoPlan(f, 5000)).toEqual({ actualizado: new Date(1000).toISOString(), cincoHoras: { porcentaje: null, reinicio: null }, sieteDias: null });
    expect(leerUsoPlan(join(dir, 'no.json'), 0)).toBeNull();
    writeFileSync(f, '{roto');
    expect(leerUsoPlan(f, 0)).toBeNull();
  });
});

describe('BarraTokens (lógica)', () => {
  it('color por nivel y hora de reinicio corta o con día', () => {
    expect([nivelUso(null), nivelUso(10), nivelUso(70), nivelUso(95)]).toEqual(['nada', 'ok', 'warn', 'err']);
    const ahora = new Date('2026-11-24T10:00:00').getTime();
    expect(textoReinicio(new Date('2026-11-24T14:30:00').toISOString(), ahora)).toBe('14:30');
    expect(textoReinicio(new Date('2026-11-27T09:05:00').toISOString(), ahora)).toMatch(/09:05$/);
    expect(textoReinicio(new Date('2026-11-27T09:05:00').toISOString(), ahora)).not.toBe('09:05');
    expect(textoReinicio(null, ahora)).toBe('');
  });
});

describe('reparto del panel derecho', () => {
  it('caben 4 terminales abiertas', () => {
    expect(MAX_PANEL).toBe(4);
    let p = { pila: [] as string[], seleccionada: null as string | null };
    for (const id of ['a', 'b', 'c', 'd']) p = abrirEnPanel(p, id);
    expect(p.pila).toEqual(['a', 'b', 'c', 'd']);
  });

  it('apila si a cada una le toca el alto mínimo útil; si no, pasa a pestañas', () => {
    expect(modoPanel(1, 200)).toBe('pila');
    expect(modoPanel(2, 2 * ALTO_MIN_PANE_PX + 8)).toBe('pila');
    expect(modoPanel(3, 700)).toBe('pestanas');
    expect(modoPanel(3, 3 * ALTO_MIN_PANE_PX + 16)).toBe('pila');
    expect(modoPanel(4, 1000)).toBe('pestanas');
  });
});
