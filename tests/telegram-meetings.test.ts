import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { dueAlerts } from '../src/server/telegram/alerts';
import { isMeeting } from '../src/server/telegram/briefs';
import { lastMeetingNote, pendingSection } from '../src/server/telegram/meetings';

// 13 nov 2026, 16:40 en Madrid; la reunion es a las 18:00 (80 min).
const NOW = new Date('2026-11-13T15:40:00Z');
let ctx: AppContext;
let vault: string;

const event = (title: string, start: string, id = title) =>
  ctx.repos.events.insert({ title, description: null, location: null, start, end: start, allDay: false, source: 'google', externalId: id, url: null });

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), 'vault-'));
  ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: vault }), { now: () => NOW });
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: 'Europe/Madrid' });
});
afterEach(() => rmSync(vault, { recursive: true, force: true }));

describe('reuniones', () => {
  it('detecta "reunión" con o sin tilde y en cualquier caso', () => {
    expect(['REUNIÓN START UP', 'reunion mentor', 'Reunión de equipo'].every(isMeeting)).toBe(true);
    expect(isMeeting('Curso: AI Fluency')).toBe(false);
  });

  it('extrae la sección «Pendiente para la próxima» hasta el siguiente encabezado', () => {
    const md = '# R1\n\n## Ideas\n- a\n\n## Pendiente para la próxima\n- [ ] Probar la skill\n2. Mirar mercado\n\n## Otra\n- no';
    expect(pendingSection(md)).toEqual(['Probar la skill', 'Mirar mercado']);
    expect(pendingSection('# sin sección')).toEqual([]);
  });

  it('manda el resumen 90 min antes con lo pendiente de la última nota y las tareas del proyecto', () => {
    const p = ctx.repos.projects.insert({ name: 'Start Up', description: null, color: '#F59E0B', archived: false });
    ctx.repos.tasks.insert({ title: 'Preparar presentación', notes: null, dueDate: '2026-11-13', dueTime: null, priority: 'alta', status: 'pendiente', projectId: p.id, weight: 1, completedAt: null } as never);
    const dir = join(vault, 'Proyectos', 'Start Up', 'Reuniones');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '2026-11-11 Reunión 1.md'), '# R1\n\n## Pendiente para la próxima\n- Buscar ideas de nicho\n');
    event('REUNIÓN START UP', '2026-11-13T17:00:00Z');

    const alerts = dueAlerts(ctx, NOW).filter((a) => a.key.startsWith('meeting:'));
    expect(alerts).toHaveLength(1);
    const text = alerts[0]!.text;
    expect(text).toContain('En 80 min (18:00): REUNIÓN START UP');
    expect(text).toContain('2026-11-11 Reunión 1');
    expect(text).toContain('Buscar ideas de nicho');
    expect(text).toContain('Preparar presentación');
    // No duplica con el aviso genérico de 60 min.
    expect(dueAlerts(ctx, NOW).some((a) => a.text.startsWith('⏰'))).toBe(false);
  });

  it('avisa también si el título no está en mayúsculas y no hay proyecto; no avisa si falta más de 90 min', () => {
    event('Reunión con el banco', '2026-11-13T17:00:00Z');
    event('Reunión lejana', '2026-11-13T19:00:00Z');
    const texts = dueAlerts(ctx, NOW).filter((a) => a.key.startsWith('meeting:')).map((a) => a.text);
    expect(texts).toEqual(['🗓️ En 80 min (18:00): Reunión con el banco']);
  });
});

describe('notas de reuniones en la estructura vieja y en la nueva', () => {
  const nota = (...ruta: string[]) => {
    const file = join(vault, ...ruta);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, `# ${ruta.at(-1)}\n`);
  };

  it.each([
    ['Start Up', ['Proyectos', 'Start Up']],
    ['Start Up', ['Empresa', 'Ideas', 'Start Up']],
    ['DJ', ['Personal', 'DJ']],
    ['Hotel Atlantico', ['Personal', 'Formacion', 'Hotel Atlantico']],
    ['Telegram', ['Sistema', 'Telegram']],
  ])('encuentra las de «%s» en %j', (proyecto, carpeta) => {
    nota(...carpeta, 'Reuniones', '2026-11-11 Reunión.md');
    expect(lastMeetingNote(vault, proyecto)?.name).toBe('2026-11-11 Reunión');
  });

  it('reconoce una carpeta renombrada por la nota índice del proyecto que lleva dentro', () => {
    nota('Empresa', 'Marketing', 'Hotel Demo', 'Hotel.md');
    nota('Empresa', 'Marketing', 'Hotel Demo', 'Reuniones', '2026-11-12 Con dirección.md');
    expect(lastMeetingNote(vault, 'Hotel')?.name).toBe('2026-11-12 Con dirección');
  });

  it('con notas en las dos estructuras gana la más reciente', () => {
    nota('Proyectos', 'Start Up', 'Reuniones', '2026-11-20 Nueva.md');
    nota('Empresa', 'Ideas', 'Start Up', 'Reuniones', '2026-11-11 Antigua.md');
    expect(lastMeetingNote(vault, 'Start Up')?.name).toBe('2026-11-20 Nueva');
  });

  it('no mira fuera de las carpetas de proyecto ni inventa coincidencias', () => {
    nota('Investigaciones', 'Start Up', 'Reuniones', '2026-11-11 Fuera.md');
    nota('Empresa', 'Ideas', 'Otra cosa', 'Reuniones', '2026-11-11 Otra.md');
    expect(lastMeetingNote(vault, 'Start Up')).toBeNull();
  });
});
