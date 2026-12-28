import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { listNotes, readNote, resolveWikiLink, searchNotes } from '../src/server/vault';

// Especificacion del visor de la boveda (notas .md del segundo cerebro): listado, enlaces
// estilo Obsidian, lectura segura, busqueda y rutas HTTP bajo /api/vault.

let root: string;

async function write(rel: string, content = '', base = root) {
  const full = join(base, ...rel.split('/'));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, 'utf8');
}

/** Crea una boveda de ejemplo con notas anidadas, carpetas ocultas y excluidas. */
async function seed() {
  await write('Inicio.md', '# Inicio\nVer [[Indice]] y [[Decisiones]].');
  await write('Memoria/Indice.md', 'Indice general. Tareas: [[../Tareas/EnCurso]] y [[Decisiones|las decisiones]].');
  await write('Memoria/Decisiones.md', 'Decision importante: usar vitest. Mas en [[Indice#Seccion]].');
  await write('Tareas/EnCurso.md', 'Tareas en curso. Volver a [[Indice]].');
  await write('Proyectos/Web/Notas.md', 'Nota profunda sin enlaces.');
  await write('.obsidian/config.md', 'oculta');
  await write('.git/HEAD.md', 'oculta');
  await write('node_modules/pkg/README.md', 'dependencia');
  await write('Copias/Vieja.md', 'copia antigua con [[Indice]]');
  await write('Memoria/tablero.canvas', '{}');
  await write('Memoria/imagen.png', 'png');
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vault-test-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('Boveda: listNotes', () => {
  it('incluye las notas anidadas con sus metadatos', async () => {
    await seed();
    const notes = await listNotes(root, ['Copias']);
    const n = notes.find((x) => x.path === 'Proyectos/Web/Notas.md');
    expect(n).toBeDefined();
    expect(n!.title).toBe('Notas');
    expect(n!.folder).toBe('Proyectos/Web');
    expect(n!.size).toBe(Buffer.byteLength('Nota profunda sin enlaces.'));
    expect(Number.isNaN(Date.parse(n!.mtime))).toBe(false);
  });

  it('las notas de la raiz tienen carpeta vacia', async () => {
    await seed();
    const notes = await listNotes(root, ['Copias']);
    expect(notes.find((x) => x.path === 'Inicio.md')?.folder).toBe('');
  });

  it('salta carpetas ocultas, node_modules y las excluidas', async () => {
    await seed();
    const paths = (await listNotes(root, ['Copias'])).map((n) => n.path);
    expect(paths.some((p) => p.startsWith('.obsidian'))).toBe(false);
    expect(paths.some((p) => p.startsWith('.git'))).toBe(false);
    expect(paths.some((p) => p.startsWith('node_modules'))).toBe(false);
    expect(paths.some((p) => p.startsWith('Copias'))).toBe(false);
  });

  it('ignora archivos que no son .md (.canvas, .png)', async () => {
    await seed();
    const paths = (await listNotes(root, ['Copias'])).map((n) => n.path);
    expect(paths.every((p) => p.endsWith('.md'))).toBe(true);
    expect(paths).not.toContain('Memoria/tablero.canvas');
    expect(paths).not.toContain('Memoria/imagen.png');
  });

  it('devuelve las rutas ordenadas y con barras normales', async () => {
    await seed();
    const paths = (await listNotes(root, ['Copias'])).map((n) => n.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths.every((p) => !p.includes('\\'))).toBe(true);
    expect(paths).toEqual([
      'Inicio.md',
      'Memoria/Decisiones.md',
      'Memoria/Indice.md',
      'Proyectos/Web/Notas.md',
      'Tareas/EnCurso.md',
    ]);
  });

  it('la exclusion solo afecta al primer nivel', async () => {
    await write('Copias/Vieja.md', 'x');
    await write('Memoria/Copias/Anidada.md', 'x');
    const paths = (await listNotes(root, ['Copias'])).map((n) => n.path);
    expect(paths).toContain('Memoria/Copias/Anidada.md');
    expect(paths).not.toContain('Copias/Vieja.md');
  });

  it('una boveda vacia devuelve una lista vacia', async () => {
    expect(await listNotes(root, ['Copias'])).toEqual([]);
  });
});

describe('Boveda: resolveWikiLink', () => {
  const paths = [
    'Inicio.md',
    'Memoria/Indice.md',
    'Memoria/Decisiones.md',
    'Tareas/EnCurso.md',
    'Proyectos/Web/Notas.md',
    'Proyectos/Notas.md',
    'Archivo/Antiguo/Profundo/Dup.md',
    'Dup.md',
  ];

  it('resuelve por nombre simple', () => {
    expect(resolveWikiLink('Decisiones', 'Inicio.md', paths)).toBe('Memoria/Decisiones.md');
  });

  it('no distingue mayusculas al buscar por nombre', () => {
    expect(resolveWikiLink('decisiones', 'Inicio.md', paths)).toBe('Memoria/Decisiones.md');
    expect(resolveWikiLink('ENCURSO', 'Inicio.md', paths)).toBe('Tareas/EnCurso.md');
  });

  it('ignora el alias tras la barra vertical', () => {
    expect(resolveWikiLink('Decisiones|las decisiones', 'Inicio.md', paths)).toBe('Memoria/Decisiones.md');
  });

  it('ignora el encabezado tras la almohadilla', () => {
    expect(resolveWikiLink('Indice#Seccion', 'Inicio.md', paths)).toBe('Memoria/Indice.md');
  });

  it('ignora a la vez encabezado y alias', () => {
    expect(resolveWikiLink('Indice#Seccion|texto', 'Inicio.md', paths)).toBe('Memoria/Indice.md');
  });

  it('acepta el destino con la extension .md explicita', () => {
    expect(resolveWikiLink('Indice.md', 'Inicio.md', paths)).toBe('Memoria/Indice.md');
  });

  it("resuelve '../Tareas/EnCurso' relativo a la carpeta de la nota de origen", () => {
    expect(resolveWikiLink('../Tareas/EnCurso', 'Memoria/Indice.md', paths)).toBe('Tareas/EnCurso.md');
  });

  it('resuelve una ruta con carpeta desde la raiz de la boveda', () => {
    expect(resolveWikiLink('Tareas/EnCurso', 'Proyectos/Web/Notas.md', paths)).toBe('Tareas/EnCurso.md');
  });

  it('una ruta con carpeta se prueba primero relativa a la nota de origen', () => {
    const p = ['Web/Notas.md', 'Proyectos/Web/Notas.md', 'Proyectos/Indice.md'];
    expect(resolveWikiLink('Web/Notas', 'Proyectos/Indice.md', p)).toBe('Proyectos/Web/Notas.md');
  });

  it('con varias coincidencias por nombre elige la de ruta mas corta', () => {
    expect(resolveWikiLink('Notas', 'Inicio.md', paths)).toBe('Proyectos/Notas.md');
    expect(resolveWikiLink('Dup', 'Memoria/Indice.md', paths)).toBe('Dup.md');
  });

  it('devuelve null si no hay coincidencia', () => {
    expect(resolveWikiLink('NoExiste', 'Inicio.md', paths)).toBeNull();
    expect(resolveWikiLink('Carpeta/NoExiste', 'Inicio.md', paths)).toBeNull();
  });
});

describe('Boveda: readNote', () => {
  it('devuelve el contenido y los metadatos de la nota', async () => {
    await seed();
    const note = await readNote(root, 'Memoria/Indice.md', ['Copias']);
    expect(note.path).toBe('Memoria/Indice.md');
    expect(note.title).toBe('Indice');
    expect(note.folder).toBe('Memoria');
    expect(note.content).toContain('Indice general.');
    expect(Number.isNaN(Date.parse(note.mtime))).toBe(false);
  });

  it('resuelve los enlaces y deja null los inexistentes', async () => {
    await write('Memoria/Indice.md', 'A [[Decisiones|alias]], B [[../Tareas/EnCurso]], C [[Fantasma]], D [[Decisiones#Parte]].');
    await write('Memoria/Decisiones.md', 'x');
    await write('Tareas/EnCurso.md', 'x');
    const note = await readNote(root, 'Memoria/Indice.md', ['Copias']);
    expect(note.links['Decisiones']).toBe('Memoria/Decisiones.md');
    expect(note.links['../Tareas/EnCurso']).toBe('Tareas/EnCurso.md');
    expect(note.links['Fantasma']).toBeNull();
    expect(note.links['Decisiones#Parte']).toBe('Memoria/Decisiones.md');
    // El alias no forma parte de la clave.
    expect(Object.keys(note.links).some((k) => k.includes('|'))).toBe(false);
  });

  it('una nota sin enlaces tiene links y backlinks vacios', async () => {
    await seed();
    const note = await readNote(root, 'Proyectos/Web/Notas.md', ['Copias']);
    expect(note.links).toEqual({});
    expect(note.backlinks).toEqual([]);
  });

  it('calcula los backlinks, incluidos los enlaces relativos con ../', async () => {
    await seed();
    const note = await readNote(root, 'Tareas/EnCurso.md', ['Copias']);
    // Memoria/Indice.md enlaza con [[../Tareas/EnCurso]].
    expect(note.backlinks).toEqual([{ path: 'Memoria/Indice.md', title: 'Indice' }]);
  });

  it('los backlinks van ordenados, sin duplicados y sin incluir la propia nota', async () => {
    await write('Destino.md', 'Me enlazo a mi misma: [[Destino]]');
    await write('Zeta.md', '[[Destino]] y otra vez [[Destino|alias]] y [[destino]]');
    await write('Alfa/Beta.md', '[[Destino]]');
    await write('Otra.md', 'sin enlace');
    const note = await readNote(root, 'Destino.md', ['Copias']);
    expect(note.backlinks).toEqual([
      { path: 'Alfa/Beta.md', title: 'Beta' },
      { path: 'Zeta.md', title: 'Zeta' },
    ]);
  });

  it('los backlinks no incluyen notas de carpetas excluidas', async () => {
    await seed();
    const note = await readNote(root, 'Memoria/Indice.md', ['Copias']);
    expect(note.backlinks.map((b) => b.path)).not.toContain('Copias/Vieja.md');
    expect(note.backlinks.map((b) => b.path)).toContain('Inicio.md');
  });
});

describe('Boveda: readNote, seguridad', () => {
  const status = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as { status?: number }).status;
    }
    return undefined;
  };

  it('rechaza con 400 una ruta que sale de la boveda con ../', async () => {
    await seed();
    await write('fuera.md', 'secreto', join(root, '..'));
    try {
      expect(await status(readNote(root, '../fuera.md', ['Copias']))).toBe(400);
      expect(await status(readNote(root, 'Memoria/../../fuera.md', ['Copias']))).toBe(400);
    } finally {
      await rm(join(root, '..', 'fuera.md'), { force: true });
    }
  });

  it('rechaza con 400 una ruta absoluta de Windows', async () => {
    await seed();
    expect(await status(readNote(root, 'C:\\Windows\\win.ini', ['Copias']))).toBe(400);
    expect(await status(readNote(root, 'C:/Users/usuario/nota.md', ['Copias']))).toBe(400);
  });

  it('rechaza con 400 una ruta absoluta POSIX', async () => {
    await seed();
    expect(await status(readNote(root, '/etc/passwd.md', ['Copias']))).toBe(400);
  });

  it("rechaza con 400 una ruta con '..\\' escrito con barra invertida", async () => {
    await seed();
    expect(await status(readNote(root, '..\\fuera.md', ['Copias']))).toBe(400);
    expect(await status(readNote(root, 'Memoria\\..\\..\\fuera.md', ['Copias']))).toBe(400);
  });

  it('rechaza con 400 un archivo que no termina en .md', async () => {
    await seed();
    await write('Memoria/secreto.txt', 'no es una nota');
    expect(await status(readNote(root, 'Memoria/secreto.txt', ['Copias']))).toBe(400);
    expect(await status(readNote(root, 'Memoria/tablero.canvas', ['Copias']))).toBe(400);
  });

  it('rechaza con 400 una nota dentro de una carpeta oculta', async () => {
    await seed();
    expect(await status(readNote(root, '.obsidian/config.md', ['Copias']))).toBe(400);
    expect(await status(readNote(root, 'Memoria/.privada/nota.md', ['Copias']))).toBe(400);
  });

  it('rechaza con 400 una nota dentro de una carpeta excluida', async () => {
    await seed();
    expect(await status(readNote(root, 'Copias/Vieja.md', ['Copias']))).toBe(400);
  });

  it('rechaza con 400 un enlace simbolico que sale de la boveda', async () => {
    const fuera = await mkdtemp(join(tmpdir(), 'vault-fuera-'));
    try {
      await write('secreto.md', 'fuera de la boveda', fuera);
      try {
        await symlink(join(fuera, 'secreto.md'), join(root, 'enlace.md'), 'file');
      } catch {
        // Windows sin permiso para crear enlaces simbolicos: no se puede probar aqui.
        return;
      }
      expect(await status(readNote(root, 'enlace.md', ['Copias']))).toBe(400);
    } finally {
      await rm(fuera, { recursive: true, force: true });
    }
  });

  it('responde 404 si la nota no existe', async () => {
    await seed();
    expect(await status(readNote(root, 'Memoria/NoExiste.md', ['Copias']))).toBe(404);
  });

  it('rechaza un archivo de mas de 2 MB con 413 o 400', async () => {
    await write('Enorme.md', 'a'.repeat(2 * 1024 * 1024 + 1));
    const s = await status(readNote(root, 'Enorme.md', ['Copias']));
    expect([400, 413]).toContain(s);
  });

  it('acepta un archivo justo por debajo de 2 MB', async () => {
    await write('Grande.md', 'a'.repeat(2 * 1024 * 1024 - 10));
    const note = await readNote(root, 'Grande.md', ['Copias']);
    expect(note.content.length).toBe(2 * 1024 * 1024 - 10);
  });
});

describe('Boveda: searchNotes', () => {
  it("'decision' encuentra 'Decisión' sin distinguir tildes", async () => {
    await write('Memoria/Notas.md', 'Esta es la Decisión final del equipo.');
    const hits = await searchNotes(root, 'decision', ['Copias']);
    expect(hits.map((h) => h.path)).toEqual(['Memoria/Notas.md']);
  });

  it('no distingue mayusculas ni al buscar con tilde', async () => {
    await write('A.md', 'texto con DECISION en mayusculas');
    const hits = await searchNotes(root, 'decisión', ['Copias']);
    expect(hits.map((h) => h.path)).toEqual(['A.md']);
  });

  it('las coincidencias en el titulo van primero', async () => {
    await write('Aaa.md', 'aqui se habla de presupuesto');
    await write('Presupuesto.md', 'contenido distinto');
    await write('Zzz.md', 'otro presupuesto mas');
    const hits = await searchNotes(root, 'presupuesto', ['Copias']);
    expect(hits[0]!.path).toBe('Presupuesto.md');
    expect(hits[0]!.inTitle).toBe(true);
    expect(hits.slice(1).every((h) => !h.inTitle)).toBe(true);
    expect(hits).toHaveLength(3);
  });

  it('el snippet contiene el termino y mide unos 160 caracteres', async () => {
    const largo = 'relleno '.repeat(60) + 'AGUJA encontrada aqui ' + 'cola '.repeat(60);
    await write('Larga.md', largo);
    const [hit] = await searchNotes(root, 'aguja', ['Copias']);
    expect(hit!.snippet.toLowerCase()).toContain('aguja');
    expect(hit!.snippet.length).toBeLessThan(260);
    expect(hit!.snippet.length).toBeLessThan(largo.length);
    expect(hit!.inTitle).toBe(false);
  });

  it('si solo coincide el titulo el snippet es el principio de la nota', async () => {
    await write('Viajes.md', 'Primer parrafo sin la palabra clave.');
    const hits = await searchNotes(root, 'viajes', ['Copias']);
    expect(hits[0]!.inTitle).toBe(true);
    expect(hits[0]!.snippet.startsWith('Primer parrafo')).toBe(true);
  });

  it('devuelve path, title y folder de cada resultado', async () => {
    await write('Proyectos/Web/Ideas.md', 'una idea brillante');
    const [hit] = await searchNotes(root, 'brillante', ['Copias']);
    expect(hit).toMatchObject({ path: 'Proyectos/Web/Ideas.md', title: 'Ideas', folder: 'Proyectos/Web' });
  });

  it('respeta el limite de resultados', async () => {
    for (let i = 0; i < 8; i++) await write(`n${i}.md`, 'palabra repetida');
    expect(await searchNotes(root, 'palabra', ['Copias'], 3)).toHaveLength(3);
    expect(await searchNotes(root, 'palabra', ['Copias'])).toHaveLength(8);
  });

  it('no busca en carpetas ocultas ni excluidas', async () => {
    await seed();
    expect(await searchNotes(root, 'copia antigua', ['Copias'])).toEqual([]);
    expect(await searchNotes(root, 'oculta', ['Copias'])).toEqual([]);
  });

  it('sin coincidencias devuelve una lista vacia', async () => {
    await seed();
    expect(await searchNotes(root, 'zzzinexistentezzz', ['Copias'])).toEqual([]);
  });
});

describe('Boveda: rutas HTTP /api/vault', () => {
  let app: Hono;
  const get = (url: string) => app.request(url, { headers: { host: 'localhost:4310' } });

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

  it('GET /api/vault/notes devuelve el listado sin carpetas excluidas', async () => {
    const res = await get('/api/vault/notes');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { notes: { path: string }[] };
    const paths = body.notes.map((n) => n.path);
    expect(paths).toContain('Memoria/Indice.md');
    expect(paths.some((p) => p.startsWith('Copias') || p.startsWith('.obsidian'))).toBe(false);
  });

  it('GET /api/vault/note devuelve el detalle con enlaces y backlinks', async () => {
    const res = await get('/api/vault/note?path=' + encodeURIComponent('Memoria/Indice.md'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { path: string; content: string; links: Record<string, string | null>; backlinks: { path: string }[] };
    expect(body.path).toBe('Memoria/Indice.md');
    expect(body.content).toContain('Indice general');
    expect(body.links['../Tareas/EnCurso']).toBe('Tareas/EnCurso.md');
    expect(body.backlinks.map((b) => b.path)).toContain('Inicio.md');
  });

  it('GET /api/vault/note responde 404 con { error } si no existe', async () => {
    const res = await get('/api/vault/note?path=Memoria/NoExiste.md');
    expect(res.status).toBe(404);
    expect(typeof ((await res.json()) as { error: unknown }).error).toBe('string');
  });

  it('GET /api/vault/note responde 400 si falta el parametro path', async () => {
    const res = await get('/api/vault/note');
    expect(res.status).toBe(400);
  });

  it('GET /api/vault/note responde 400 con ../ y con %2e%2e codificado', async () => {
    for (const p of ['../fuera.md', '%2e%2e/fuera.md', '%2e%2e%2ffuera.md', '..%5Cfuera.md']) {
      const res = await get('/api/vault/note?path=' + p);
      expect(res.status, p).toBe(400);
      expect(typeof ((await res.json()) as { error: unknown }).error).toBe('string');
    }
  });

  it('GET /api/vault/note responde 400 con una ruta codificada en la propia URL', async () => {
    const res = await get('/api/vault/%2e%2e/%2e%2e/fuera.md');
    expect([400, 404]).toContain(res.status);
  });

  it('GET /api/vault/note responde 400 con carpeta oculta, excluida o extension distinta', async () => {
    for (const p of ['.obsidian/config.md', 'Copias/Vieja.md', 'Memoria/tablero.canvas']) {
      const res = await get('/api/vault/note?path=' + encodeURIComponent(p));
      expect(res.status, p).toBe(400);
    }
  });

  it('GET /api/vault/search devuelve los resultados', async () => {
    const res = await get('/api/vault/search?q=' + encodeURIComponent('decision'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { hits: { path: string; snippet: string; inTitle: boolean }[] };
    expect(body.hits.map((h) => h.path)).toContain('Memoria/Decisiones.md');
    expect(body.hits[0]!.inTitle).toBe(true);
  });

  it('GET /api/vault/search con q de menos de 2 caracteres devuelve hits vacios', async () => {
    const res = await get('/api/vault/search?q=a');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hits: [] });
    const sinQ = await get('/api/vault/search');
    expect(sinQ.status).toBe(200);
    expect(await sinQ.json()).toEqual({ hits: [] });
  });

  it('GET /api/vault/search con q de mas de 200 caracteres responde 400', async () => {
    const res = await get('/api/vault/search?q=' + 'a'.repeat(201));
    expect(res.status).toBe(400);
  });

  it('GET /api/vault/search acepta q de exactamente 200 caracteres', async () => {
    const res = await get('/api/vault/search?q=' + 'a'.repeat(200));
    expect(res.status).toBe(200);
  });
});

describe('Boveda: regresiones de la auditoria de seguridad', () => {
  const status = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as { status?: number }).status;
    }
    return undefined;
  };

  /** Crea una junction; devuelve false si el sistema no lo permite. */
  const junction = async (dest: string, link: string) => {
    try {
      await symlink(dest, link, 'junction');
      return true;
    } catch {
      return false;
    }
  };

  it('las carpetas excluidas se comparan sin distinguir mayusculas (readNote)', async () => {
    await write('Copias/Secreta.md', 'secreta');
    await write('node_modules/x.md', 'dep');
    expect(await status(readNote(root, 'copias/Secreta.md', ['Copias']))).toBe(400);
    expect(await status(readNote(root, 'COPIAS/SECRETA.MD', ['Copias']))).toBe(400);
    expect(await status(readNote(root, 'NODE_MODULES/x.md', ['Copias']))).toBe(400);
  });

  it('listNotes no lista una carpeta «copias» en minusculas', async () => {
    await write('copias/Minus.md', 'x');
    await write('Visible.md', 'x');
    const paths = (await listNotes(root, ['Copias'])).map((n) => n.path);
    expect(paths).toEqual(['Visible.md']);
  });

  it('una junction dentro de la boveda hacia una carpeta excluida da 400', async () => {
    await write('Copias/Secreta.md', 'secreta');
    if (!(await junction(join(root, 'Copias'), join(root, 'jn')))) return;
    expect(await status(readNote(root, 'jn/Secreta.md', ['Copias']))).toBe(400);
  });

  it('una junction dentro de la boveda hacia una carpeta oculta da 400', async () => {
    await write('.obsidian/oculta.md', 'oculta');
    if (!(await junction(join(root, '.obsidian'), join(root, 'jo')))) return;
    expect(await status(readNote(root, 'jo/oculta.md', ['Copias']))).toBe(400);
  });

  it("los archivos que empiezan por punto (como '..nota.md') son ocultos: ni se listan ni se leen", async () => {
    await write('..nota.md', 'contenido de la nota rara');
    await write('Visible.md', 'hola');
    expect((await listNotes(root, ['Copias'])).map((n) => n.path)).toEqual(['Visible.md']);
    await expect(readNote(root, '..nota.md', ['Copias'])).rejects.toMatchObject({ status: 400 });
  });

  it('[[constructor]] y [[__proto__]] se guardan como claves null en un objeto sin prototipo', async () => {
    await write('Peligrosa.md', 'Enlaces [[constructor]] y [[__proto__]].');
    const { links } = await readNote(root, 'Peligrosa.md', ['Copias']);
    expect(Object.getPrototypeOf(links)).toBeNull();
    expect(Object.keys(links).sort()).toEqual(['__proto__', 'constructor']);
    expect(links['constructor']).toBeNull();
    expect(links['__proto__']).toBeNull();
  });

  it('el fragmento de busqueda contiene el termino aunque haya mucho texto con tildes', async () => {
    await write('Tildes.md', 'canción '.repeat(40) + 'AGUJA y más texto');
    const [hit] = await searchNotes(root, 'aguja', ['Copias']);
    expect(hit!.snippet).toContain('AGUJA');
  });
});
