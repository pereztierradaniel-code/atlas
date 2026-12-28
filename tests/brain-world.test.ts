import { describe, expect, it } from 'vitest';
import { FOLDER_COLORS, folderColor, type GraphNote } from '../src/client/pages/brain/graph';
import { OTHER_KEY, colorOfKey, destino, groupNotes, noteFor } from '../src/client/pages/brain/world';

// Agrupación de las notas en estructuras: una por proyecto o carpeta principal.

const note = (path: string, words = 600, links: string[] = []): GraphNote => ({
  path,
  title: path.replace(/^.*\//, '').replace(/\.md$/, ''),
  folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  mtime: '2026-11-01T00:00:00.000Z',
  words,
  heads: [],
  links,
});

const folder = (name: string, count = 3, words = 600) => Array.from({ length: count }, (_, i) => note(`${name}/N${i}.md`, words));

const base = [
  ...folder('Memoria'),
  ...folder('Tareas'),
  ...folder('Proyectos/PersonalOS', 4),
  note('Proyectos/PersonalOS.md'),
  ...folder('Proyectos/Telegram'),
  ...folder('Graphify', 2, 900),
  note('Suelta/Una.md', 200),
];

describe('agrupación en estructuras', () => {
  it('cada proyecto de Proyectos/ es su propia estructura, con su nota índice dentro', () => {
    const keys = groupNotes(base).map((g) => g.key);
    expect(keys).toContain('Proyectos/PersonalOS');
    expect(keys).toContain('Proyectos/Telegram');
    expect(keys).not.toContain('Proyectos');
    const pos = groupNotes(base).find((g) => g.key === 'Proyectos/PersonalOS')!;
    expect(pos.notes.map((n) => n.path)).toContain('Proyectos/PersonalOS.md');
    expect(pos.name).toBe('PersonalOS');
  });

  it('una carpeta con 3 notas o 1.500 palabras tiene estructura; si no, va a «otros»', () => {
    const groups = groupNotes(base);
    const keys = groups.map((g) => g.key);
    expect(keys).toContain('Graphify'); // 2 notas pero 1.800 palabras
    expect(keys).not.toContain('Suelta');
    expect(groups.find((g) => g.key === OTHER_KEY)!.notes.map((n) => n.path)).toEqual(['Suelta/Una.md']);
  });

  it('como mucho 18 estructuras: las más pequeñas pasan a «otros»', () => {
    const many = Array.from({ length: 25 }, (_, i) => folder(`C${String(i).padStart(2, '0')}`, 3, 300 + i * 10)).flat();
    const groups = groupNotes(many);
    expect(groups.length).toBeLessThanOrEqual(18);
    expect(groups.reduce((s, g) => s + g.notes.length, 0)).toBe(many.length);
  });
});

describe('estructura nueva (Empresa / Personal / Sistema)', () => {
  const project = (path: string) => [note(`${path}/EnCurso.md`), note(`${path}/Decisiones.md`), note(`${path}/Historico.md`)];
  const nuevas = [
    ...project('Empresa/Marketing/Hotel Demo'),
    note('Empresa/Marketing/Hotel Demo/Hotel.md'),
    note('Empresa/Marketing/Hotel Demo/Marca/Logo.md'),
    ...project('Empresa/Webs/WebBarberia'),
    ...project('Personal/DJ'),
    ...project('Personal/Formacion/Hotel Atlantico'),
    ...project('Sistema/PersonalOS'),
    ...folder('Sistema/Mods/RevisorCV'),
    ...folder('Sistema/Graphify/Atlas'),
    ...folder('Proyectos/Telegram'),
  ];

  it('cada proyecto o cliente es su propia estructura, con sus subcarpetas dentro', () => {
    const groups = groupNotes(nuevas);
    expect(groups.map((g) => g.key).sort()).toEqual(
      [
        'Empresa/Marketing/Hotel Demo',
        'Empresa/Webs/WebBarberia',
        'Personal/DJ',
        'Personal/Formacion/Hotel Atlantico',
        'Proyectos/Telegram',
        'Sistema/Graphify',
        'Sistema/Mods',
        'Sistema/PersonalOS',
      ].sort(),
    );
    const hotel = groups.find((g) => g.key === 'Empresa/Marketing/Hotel Demo')!;
    expect(hotel.notes).toHaveLength(5);
    expect(hotel.name).toBe('Hotel Demo');
    expect(groups.find((g) => g.key === 'Personal/Formacion/Hotel Atlantico')!.name).toBe('Hotel Atlantico');
  });

  it('sin EnCurso.md agrupa por la posición en el mapa', () => {
    const keys = groupNotes([...folder('Empresa/Ventas/Captacion de clientes'), ...folder('Personal/Profesional/CV'), ...folder('Empresa')]).map((g) => g.key);
    expect(keys.sort()).toEqual(['Empresa', 'Empresa/Ventas/Captacion de clientes', 'Personal/Profesional']);
  });

  it('las notas índice de área no arrastran a sus proyectos a una sola estructura', () => {
    const keys = groupNotes([note('Empresa/Webs/EnCurso.md'), ...project('Empresa/Webs/Una'), ...project('Empresa/Webs/Otra')]).map((g) => g.key);
    expect(keys).toContain('Empresa/Webs/Una');
    expect(keys).toContain('Empresa/Webs/Otra');
  });

  it('colorea cada carpeta de primer nivel y mantiene el color de Graphify tras la mudanza', () => {
    const tops = ['Empresa', 'Personal', 'Sistema'];
    for (const top of tops) expect(folderColor(`${top}/x`)).toBe(FOLDER_COLORS[top]);
    expect(new Set(tops.map((t) => FOLDER_COLORS[t])).size).toBe(3);
    expect(colorOfKey('Sistema/Graphify')).toEqual(colorOfKey('Graphify'));
    const distintos = ['Empresa/Marketing/Hotel Demo', 'Empresa/Webs/WebBarberia', 'Sistema/PersonalOS', 'Personal/DJ'].map((k) => colorOfKey(k).join());
    expect(new Set(distintos).size).toBeGreaterThan(1);
  });
});

describe('destino de la araña', () => {
  it('si la nota de destino ya no existe, usa la siguiente que sí', () => {
    const notas = [note('Tareas/Uno.md'), note('Memoria/Dos.md')];
    expect(destino(notas, 'Tareas/Borrada.md', 'Memoria/Dos.md', 'Tareas/Uno.md')).toBe('Memoria/Dos.md');
    expect(destino(notas, null, null)).toBeNull();
  });

  it('una búsqueda en una carpeta lleva a una nota de esa carpeta', () => {
    const notes = [note('Memoria/Indice.md', 100), note('Memoria/Decisiones.md', 900), note('Tareas/EnCurso.md')];
    expect(noteFor(notes, 'Tareas/EnCurso.md')?.path).toBe('Tareas/EnCurso.md');
    expect(noteFor(notes, 'Memoria')?.path).toBe('Memoria/Decisiones.md');
    expect(noteFor(notes, 'NoExiste')).toBeNull();
  });
});
