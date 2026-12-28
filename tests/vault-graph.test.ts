import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { vaultGraph, type GraphNote } from '../src/server/vault';

// Especificacion del grafo de la boveda (GET /api/vault/graph): una entrada por nota con
// palabras, encabezados y enlaces [[...]] ya resueltos, con las reglas de listNotes y cache.

let root: string;

async function write(rel: string, content = '') {
  const full = join(root, ...rel.split('/'));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, 'utf8');
}

async function seed() {
  await write('Inicio.md', '# Inicio\nVer [[Indice]], [[Decisiones|las decisiones]] y otra vez [[Indice#Seccion]].\n\n## Enlaces\nNada: [[NoExiste]] ni [[Inicio]].');
  await write('Memoria/Indice.md', '# Indice\nTareas: [[../Tareas/EnCurso]].\n### Detalle\n#### Nivel cuatro\n# Indice\n');
  await write('Memoria/Decisiones.md', 'Una dos tres cuatro cinco.');
  await write('Tareas/EnCurso.md', 'Volver a [[Memoria/Indice]].');
  await write('.obsidian/oculta.md', '# Oculta');
  await write('Memoria/.secreta.md', '# Secreta');
  await write('Copias/Vieja.md', 'copia [[Indice]]');
  await write('Memoria/tablero.canvas', '{}');
}

const byPath = (notes: GraphNote[], path: string) => notes.find((n) => n.path === path);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vault-graph-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('Grafo de la boveda: vaultGraph', () => {
  it('devuelve una entrada por nota con path, title, folder y mtime', async () => {
    await seed();
    const { notes } = await vaultGraph(root, ['Copias']);
    const n = byPath(notes, 'Memoria/Indice.md')!;
    expect(n).toBeDefined();
    expect(n.title).toBe('Indice');
    expect(n.folder).toBe('Memoria');
    expect(Number.isNaN(Date.parse(n.mtime))).toBe(false);
    expect(Object.keys(n).sort()).toEqual(['broken', 'folder', 'heads', 'links', 'mtime', 'path', 'size', 'title', 'words']);
  });

  it('resuelve los enlaces como Obsidian, sin null, sin duplicados y sin la propia nota', async () => {
    await seed();
    const { notes } = await vaultGraph(root, ['Copias']);
    expect(byPath(notes, 'Inicio.md')!.links.sort()).toEqual(['Memoria/Decisiones.md', 'Memoria/Indice.md']);
    expect(byPath(notes, 'Memoria/Indice.md')!.links).toEqual(['Tareas/EnCurso.md']);
    expect(byPath(notes, 'Tareas/EnCurso.md')!.links).toEqual(['Memoria/Indice.md']);
    expect(byPath(notes, 'Memoria/Decisiones.md')!.links).toEqual([]);
  });

  it('recoge los encabezados de nivel 1 a 3 sin almohadillas y sin repetir', async () => {
    await seed();
    const { notes } = await vaultGraph(root, ['Copias']);
    expect(byPath(notes, 'Memoria/Indice.md')!.heads).toEqual(['Indice', 'Detalle']);
    expect(byPath(notes, 'Inicio.md')!.heads).toEqual(['Inicio', 'Enlaces']);
  });

  it('ignora los encabezados dentro de bloques de codigo', async () => {
    await write('Codigo.md', '# Real\n```bash\n# comentario de bash\n```\n## Otro');
    const { notes } = await vaultGraph(root, []);
    expect(byPath(notes, 'Codigo.md')!.heads).toEqual(['Real', 'Otro']);
  });

  it('como mucho 24 encabezados', async () => {
    await write('Muchos.md', Array.from({ length: 40 }, (_, i) => `## Seccion ${i}`).join('\n'));
    const { notes } = await vaultGraph(root, []);
    const heads = byPath(notes, 'Muchos.md')!.heads;
    expect(heads).toHaveLength(24);
    expect(heads[0]).toBe('Seccion 0');
  });

  it('cuenta las palabras', async () => {
    await seed();
    const { notes } = await vaultGraph(root, ['Copias']);
    expect(byPath(notes, 'Memoria/Decisiones.md')!.words).toBe(5);
    await write('Vacia.md', '');
    expect(byPath((await vaultGraph(root, ['Copias'])).notes, 'Vacia.md')!.words).toBe(0);
  });

  it('aplica las reglas de listNotes: ocultas, excluidas y solo .md', async () => {
    await seed();
    const paths = (await vaultGraph(root, ['Copias'])).notes.map((n) => n.path);
    expect(paths.sort()).toEqual(['Inicio.md', 'Memoria/Decisiones.md', 'Memoria/Indice.md', 'Tareas/EnCurso.md']);
  });

  it('incluye el tamano en bytes y los enlaces [[...]] que no llevan a ninguna nota', async () => {
    await seed();
    const { notes } = await vaultGraph(root, ['Copias']);
    const inicio = byPath(notes, 'Inicio.md')!;
    expect(inicio.broken).toEqual(['NoExiste']);
    expect(inicio.size).toBe(Buffer.byteLength('# Inicio\nVer [[Indice]], [[Decisiones|las decisiones]] y otra vez [[Indice#Seccion]].\n\n## Enlaces\nNada: [[NoExiste]] ni [[Inicio]].'));
    expect(byPath(notes, 'Memoria/Indice.md')!.broken).toEqual([]);
  });

  it('las notas de mas de 2 MB salen sin palabras, encabezados ni enlaces', async () => {
    await write('Grande.md', '# Titulo [[Inicio]]\n' + 'palabra '.repeat(300_000));
    await write('Inicio.md', '# Inicio');
    const g = byPath((await vaultGraph(root, [])).notes, 'Grande.md')!;
    expect(g).toEqual(expect.objectContaining({ words: 0, heads: [], links: [], broken: [] }));
    expect(g.size).toBeGreaterThan(2_000_000);
  });

  it('usa la cache si nada cambia', async () => {
    await seed();
    const a = await vaultGraph(root, ['Copias']);
    const b = await vaultGraph(root, ['Copias']);
    expect(b).toBe(a);
  });

  it('dos peticiones a la vez comparten la misma reconstruccion', async () => {
    await seed();
    const [a, b] = await Promise.all([vaultGraph(root, ['Copias']), vaultGraph(root, ['Copias'])]);
    expect(b).toBe(a);
  });

  it('la cache se invalida al cambiar una nota', async () => {
    await seed();
    const a = await vaultGraph(root, ['Copias']);
    await write('Memoria/Decisiones.md', 'Ahora enlaza a [[Inicio]] con mas palabras que antes.');
    // Mismo instante: el cambio de tamano basta para invalidar.
    const b = await vaultGraph(root, ['Copias']);
    expect(b).not.toBe(a);
    expect(byPath(b.notes, 'Memoria/Decisiones.md')!.links).toEqual(['Inicio.md']);
  });

  it('la cache se invalida si cambia solo la fecha de modificacion', async () => {
    await seed();
    const a = await vaultGraph(root, ['Copias']);
    const later = new Date(Date.now() + 60_000);
    await utimes(join(root, 'Inicio.md'), later, later);
    const b = await vaultGraph(root, ['Copias']);
    expect(b).not.toBe(a);
    expect(byPath(b.notes, 'Inicio.md')!.mtime).toBe(later.toISOString());
  });

  it('la cache se invalida al aparecer o desaparecer notas y al cambiar las exclusiones', async () => {
    await seed();
    const a = await vaultGraph(root, ['Copias']);
    await write('Nueva.md', 'hola');
    const b = await vaultGraph(root, ['Copias']);
    expect(b).not.toBe(a);
    expect(b.notes.map((n) => n.path)).toContain('Nueva.md');
    const c = await vaultGraph(root, []);
    expect(c.notes.map((n) => n.path)).toContain('Copias/Vieja.md');
  });
});

describe('Grafo de la boveda: GET /api/vault/graph', () => {
  let app: Hono;

  beforeEach(async () => {
    await seed();
    app = createApp(
      createContext(
        loadConfig({
          databasePath: ':memory:',
          vaultPath: root,
          vaultExclude: ['Copias'],
          ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 },
        }),
      ),
      { ai: null },
    );
  });

  it('devuelve { notes } con el contrato GraphNote', async () => {
    const res = await app.request('/api/vault/graph', { headers: { host: 'localhost:4310' } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { notes: GraphNote[] };
    const n = byPath(body.notes, 'Inicio.md')!;
    expect(n.links.sort()).toEqual(['Memoria/Decisiones.md', 'Memoria/Indice.md']);
    expect(n.heads).toEqual(['Inicio', 'Enlaces']);
    expect(typeof n.words).toBe('number');
    expect(body.notes.some((x) => x.path.startsWith('Copias'))).toBe(false);
  });

  it('las cifras del panel de Atlas salen de las notas reales', async () => {
    const res = await app.request('/api/vault/stats', { headers: { host: 'localhost:4310' } });
    const { notes } = await vaultGraph(root, ['Copias']);
    expect(await res.json()).toEqual({ notes: notes.length, links: notes.flatMap((n) => n.links).length });
    expect(notes.length).toBe(4);
  });

  it('va detras del inicio de sesion', async () => {
    const res = await app.request('/api/vault/graph', { headers: { host: 'localhost:4310', 'x-forwarded-for': '100.64.0.7' } });
    expect(res.status).toBe(401);
  });
});
