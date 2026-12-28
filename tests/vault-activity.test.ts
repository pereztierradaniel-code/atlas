import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { appendFile, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { activityFeed, createActivityFeed, parseActivityLine, type ActivityFeed, type SpiderEvent } from '../src/server/vault-activity';

// Especificacion de la actividad de la arana: el hook PostToolUse de Claude Code que anota
// en un .jsonl las notas que se leen, escriben o buscan; el lector que sigue ese archivo y
// la ruta SSE GET /api/vault/activity que lo emite en tiempo real.

const HOOK = resolve('scripts/spider-hook.mjs');

let dir: string;
let vault: string;
/** Copia temporal del repositorio: el hook lee su .env y escribe en su data/. */
let repo: string;
let jsonl: string;

/** .env temporal del repositorio copiado (nunca el real). */
const writeEnv = (text: string) => writeFile(join(repo, '.env'), text, 'utf8');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vault-activity-'));
  vault = join(dir, 'Boveda');
  repo = join(dir, 'repo');
  jsonl = join(repo, 'data', 'vault-activity.jsonl');
  await mkdir(join(vault, 'Memoria'), { recursive: true });
  await writeFile(join(vault, 'Memoria', 'Indice.md'), '# Indice', 'utf8');
  await mkdir(join(repo, 'scripts'), { recursive: true });
  await copyFile(HOOK, join(repo, 'scripts', 'spider-hook.mjs'));
  await writeEnv(`# configuracion de prueba\nVAULT_PATH="${vault}"\nVAULT_EXCLUDE=Copias\n`);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Ejecuta el hook como lo haria Claude Code: JSON por stdin y variables de entorno. */
function runHook(input: unknown, extraEnv: Record<string, string> = {}) {
  // Sin las variables de la boveda del proceso de pruebas: el hook no debe leerlas del entorno.
  const { VAULT_PATH: _a, VAULT_EXCLUDE: _b, VAULT_ACTIVITY_PATH: _c, PERSONALOS_SPIDER_TEST_OUT: _d, ...base } = process.env;
  const res = spawnSync(process.execPath, [join(repo, 'scripts', 'spider-hook.mjs')], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: { ...base, ...extraEnv },
    encoding: 'utf8',
    timeout: 15_000,
  });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

async function lines(file = jsonl): Promise<SpiderEvent[]> {
  if (!existsSync(file)) return [];
  return (await readFile(file, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as SpiderEvent);
}

const line = (ev: Partial<SpiderEvent>) => JSON.stringify({ ts: new Date().toISOString(), kind: 'read', path: 'Memoria/Indice.md', tool: 'Read', ...ev }) + '\n';

async function waitFor<T>(fn: () => T | Promise<T>, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Tiempo de espera agotado');
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('Hook de la arana (scripts/spider-hook.mjs)', () => {
  it('Read de una nota de la boveda anota kind read con la ruta relativa', async () => {
    const r = runHook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: join(vault, 'Memoria', 'Indice.md') } });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('');
    const evs = await lines();
    expect(evs).toHaveLength(1);
    expect(evs[0]).toEqual({ ts: expect.any(String), kind: 'read', path: 'Memoria/Indice.md', tool: 'Read' });
    expect(Number.isNaN(Date.parse(evs[0]!.ts))).toBe(false);
  });

  it('Edit anota kind write', async () => {
    const r = runHook({ tool_name: 'Edit', tool_input: { file_path: join(vault, 'Memoria', 'Indice.md'), old_string: 'secreto', new_string: 'otro' } });
    expect(r.code).toBe(0);
    const evs = await lines();
    expect(evs.map((e) => e.kind)).toEqual(['write']);
    // Nunca se guarda contenido de las notas.
    expect(await readFile(jsonl, 'utf8')).not.toContain('secreto');
  });

  it('Write, MultiEdit y NotebookEdit tambien son write', async () => {
    runHook({ tool_name: 'Write', tool_input: { file_path: join(vault, 'Nueva.md'), content: 'x' } });
    runHook({ tool_name: 'MultiEdit', tool_input: { file_path: join(vault, 'Nueva.md') } });
    runHook({ tool_name: 'NotebookEdit', tool_input: { notebook_path: join(vault, 'Nueva.md') } });
    expect((await lines()).map((e) => [e.kind, e.path, e.tool])).toEqual([
      ['write', 'Nueva.md', 'Write'],
      ['write', 'Nueva.md', 'MultiEdit'],
      ['write', 'Nueva.md', 'NotebookEdit'],
    ]);
  });

  it('Grep sobre la carpeta Memoria anota search con path Memoria', async () => {
    const r = runHook({ tool_name: 'Grep', tool_input: { pattern: 'decision', path: join(vault, 'Memoria') } });
    expect(r.code).toBe(0);
    expect((await lines()).map((e) => [e.kind, e.path])).toEqual([['search', 'Memoria']]);
  });

  it('Glob en la raiz de la boveda anota search con path vacio', async () => {
    runHook({ tool_name: 'Glob', tool_input: { pattern: '**/*.md', path: vault } });
    expect((await lines()).map((e) => [e.kind, e.path])).toEqual([['search', '']]);
  });

  it('Grep sobre un archivo de la boveda guarda su carpeta', async () => {
    runHook({ tool_name: 'Grep', tool_input: { pattern: 'x', path: join(vault, 'Memoria', 'Indice.md') } });
    expect((await lines()).map((e) => e.path)).toEqual(['Memoria']);
  });

  it.each([
    ['una ruta fuera de la boveda', () => ({ tool_name: 'Read', tool_input: { file_path: join(dir, 'Fuera.md') } })],
    ['un .txt', () => ({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Memoria', 'notas.txt') } })],
    ['una carpeta oculta', () => ({ tool_name: 'Read', tool_input: { file_path: join(vault, '.obsidian', 'config.md') } })],
    ['un archivo oculto', () => ({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Memoria', '.oculta.md') } })],
    ['la carpeta Copias', () => ({ tool_name: 'Edit', tool_input: { file_path: join(vault, 'Copias', 'Vieja.md') } })],
    ['la carpeta copias en minusculas', () => ({ tool_name: 'Read', tool_input: { file_path: join(vault, 'copias', 'Vieja.md') } })],
    ['una busqueda en Copias', () => ({ tool_name: 'Grep', tool_input: { pattern: 'x', path: join(vault, 'Copias') } })],
    ['una herramienta que no se sigue', () => ({ tool_name: 'WebFetch', tool_input: { file_path: join(vault, 'Memoria', 'Indice.md') } })],
    ['una entrada sin ruta', () => ({ tool_name: 'Read', tool_input: {} })],
    ['un JSON roto', () => ('{"tool_name": "Read", "tool_input": ')],
    ['una entrada vacia', () => ('')],
  ])('%s no escribe nada y sale con codigo 0', async (_name, input) => {
    const r = runHook(input());
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('');
    expect(await lines()).toEqual([]);
  });

  it('si el archivo pasa de 1 MB conserva solo las ultimas 500 lineas', async () => {
    await mkdir(dirname(jsonl), { recursive: true });
    const old = Array.from({ length: 6000 }, (_, i) => JSON.stringify({ ts: new Date(0).toISOString(), kind: 'read', path: `Antigua/${i}-${'x'.repeat(150)}.md`, tool: 'Read' })).join('\n') + '\n';
    await writeFile(jsonl, old, 'utf8');
    expect(Buffer.byteLength(old)).toBeGreaterThan(1024 * 1024);
    const r = runHook({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Memoria', 'Indice.md') } });
    expect(r.code).toBe(0);
    const evs = await lines();
    expect(evs).toHaveLength(500);
    expect(evs.at(-1)!.path).toBe('Memoria/Indice.md');
    expect(evs[0]!.path.startsWith('Antigua/5501-')).toBe(true);
  });
});

describe('Hook de la arana: endurecimiento', () => {
  const readIndice = () => ({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Memoria', 'Indice.md') } });
  const antiguas = (n: number) => Array.from({ length: n }, (_, i) => line({ path: `Antigua/${i}-${'x'.repeat(150)}.md` })).join('');

  it('ignora VAULT_ACTIVITY_PATH del entorno y no toca el archivo al que apunta', async () => {
    const ajeno = join(dir, 'otro-programa.log');
    const contenido = Array.from({ length: 2000 }, (_, i) => `linea ${i} ${'y'.repeat(600)}`).join('\n') + '\n';
    await writeFile(ajeno, contenido, 'utf8');
    const r = runHook(readIndice(), { VAULT_ACTIVITY_PATH: ajeno });
    expect(r.code).toBe(0);
    expect(await readFile(ajeno, 'utf8')).toBe(contenido);
    expect((await lines()).map((e) => e.path)).toEqual(['Memoria/Indice.md']);
  });

  it('PERSONALOS_SPIDER_TEST_OUT solo vale si el archivo se llama vault-activity.jsonl', async () => {
    const otro = join(dir, 'salida', 'vault-activity.jsonl');
    runHook(readIndice(), { PERSONALOS_SPIDER_TEST_OUT: otro });
    expect((await lines(otro)).map((e) => e.path)).toEqual(['Memoria/Indice.md']);
    expect(await lines()).toEqual([]);

    const malo = join(dir, 'salida', 'registro.log');
    runHook(readIndice(), { PERSONALOS_SPIDER_TEST_OUT: malo });
    expect(existsSync(malo)).toBe(false);
    expect((await lines()).map((e) => e.path)).toEqual(['Memoria/Indice.md']);
  });

  it('nunca recorta ni toca un archivo cuya primera linea no es un evento valido', async () => {
    await mkdir(dirname(jsonl), { recursive: true });
    const ajeno = 'cabecera de otro programa\n' + antiguas(6000);
    await writeFile(jsonl, ajeno, 'utf8');
    const r = runHook(readIndice());
    expect(r.code).toBe(0);
    expect(await readFile(jsonl, 'utf8')).toBe(ajeno);
  });

  it('el recorte no deja temporales', async () => {
    await mkdir(dirname(jsonl), { recursive: true });
    await writeFile(jsonl, antiguas(6000), 'utf8');
    runHook(readIndice());
    expect((await stat(jsonl)).size).toBeLessThan(1024 * 1024);
    expect((await readdir(dirname(jsonl))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('VAULT_PATH y VAULT_EXCLUDE del entorno del proceso no cuentan: manda el .env del repositorio', async () => {
    const otra = join(dir, 'OtraBoveda');
    await mkdir(otra, { recursive: true });
    runHook({ tool_name: 'Read', tool_input: { file_path: join(otra, 'Nota.md') } }, { VAULT_PATH: otra });
    expect(await lines()).toEqual([]);
    runHook(readIndice(), { VAULT_PATH: otra, VAULT_EXCLUDE: 'Memoria' });
    expect((await lines()).map((e) => e.path)).toEqual(['Memoria/Indice.md']);
  });

  it('VAULT_EXCLUDE del .env sustituye a Copias, como en el servidor', async () => {
    await writeEnv(`VAULT_PATH=${vault}\nVAULT_EXCLUDE=Privado\n`);
    await mkdir(join(vault, 'Privado'), { recursive: true });
    await mkdir(join(vault, 'Copias'), { recursive: true });
    runHook({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Privado', 'x.md') } });
    expect(await lines()).toEqual([]);
    runHook({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Copias', 'x.md') } });
    expect((await lines()).map((e) => e.path)).toEqual(['Copias/x.md']);
  });

  it('sin .env usa la boveda por defecto y no anota una nota de otra carpeta', async () => {
    await rm(join(repo, '.env'));
    const r = runHook(readIndice());
    expect(r.code).toBe(0);
    expect(await lines()).toEqual([]);
  });

  it.skipIf(process.platform !== 'win32')('guarda la ruta canonica aunque llegue con otras mayusculas', async () => {
    runHook({ tool_name: 'Read', tool_input: { file_path: join(vault, 'memoria', 'INDICE.md').toLowerCase() } });
    // Nota que aun no existe: se normaliza la carpeta y se conserva el nombre.
    runHook({ tool_name: 'Write', tool_input: { file_path: join(vault, 'MEMORIA', 'Nueva.md') } });
    runHook({ tool_name: 'Grep', tool_input: { pattern: 'x', path: join(vault, 'memoria').toUpperCase() } });
    expect((await lines()).map((e) => e.path)).toEqual(['Memoria/Indice.md', 'Memoria/Nueva.md', 'Memoria']);
  });

  it.each([
    ['una ruta UNC con barras invertidas', '\\\\servidor\\recurso\\Nota.md'],
    ['una ruta UNC con barras normales', '//servidor/recurso/Nota.md'],
  ])('rechaza %s sin anotar nada', async (_name, raw) => {
    const r = runHook({ tool_name: 'Read', tool_input: { file_path: raw } });
    expect(r.code).toBe(0);
    expect(await lines()).toEqual([]);
  });

  it('rechaza rutas con caracteres de control', async () => {
    runHook({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Memoria', 'Mala\u0007.md') } });
    runHook({ tool_name: 'Read', tool_input: { file_path: join(vault, 'Memoria', 'Mala\n.md') } });
    expect(await lines()).toEqual([]);
  });
});

describe('Hook de la arana: comandos de terminal', () => {
  /** Ruta con barras normales, como se escribe en Git Bash. */
  const b = (...p: string[]) => join(vault, ...p).replaceAll('\\', '/');
  const w = (...p: string[]) => join(vault, ...p);

  beforeEach(async () => {
    await writeFile(join(vault, 'Memoria', 'Dos.md'), '# Dos', 'utf8');
    await writeFile(join(vault, 'Memoria', 'Con espacio.md'), 'x', 'utf8');
    await writeFile(join(vault, 'Memoria', 'datos.txt'), 'x', 'utf8');
  });

  const bash: [string, () => string, string[]][] = [
    ['cat', () => `cat "${b('Memoria', 'Indice.md')}"`, ['read Memoria/Indice.md']],
    ['varias notas seguidas', () => `head -n 20 "${b('Memoria', 'Indice.md')}"; tail -5 '${b('Memoria', 'Dos.md')}' | grep x`, ['read Memoria/Indice.md', 'read Memoria/Dos.md']],
    ['cd y ruta relativa', () => `cd "${b()}" && cat Memoria/Indice.md`, ['read Memoria/Indice.md']],
    ['variable', () => `V="${b('Memoria')}"\ncat "$V/Indice.md" "\${V}/Con espacio.md"`, ['read Memoria/Indice.md', 'read Memoria/Con espacio.md']],
    ['sed -n lee', () => `sed -n '1,20p' "${b('Memoria', 'Indice.md')}"`, ['read Memoria/Indice.md']],
    ['sed -i escribe', () => `sed -i 's/a/b/' "${b('Memoria', 'Indice.md')}"`, ['write Memoria/Indice.md']],
    ['redireccion', () => `echo "ver ${b('Memoria', 'Dos.md')}" >> "${b('Memoria', 'Indice.md')}" 2>&1`, ['write Memoria/Indice.md']],
    ['heredoc: escribe y no mira el contenido', () => `cat > "${b('Memoria', 'Indice.md')}" <<'EOF'\ncat "${b('Memoria', 'Dos.md')}"\nEOF\necho listo`, ['write Memoria/Indice.md']],
    ['leer y escribir la misma nota cuenta como escritura', () => `cat "${b('Memoria', 'Indice.md')}"; echo x >> "${b('Memoria', 'Indice.md')}"`, ['write Memoria/Indice.md']],
    ['cp', () => `cp "${b('Memoria', 'Indice.md')}" "${b('Memoria', 'Dos.md')}"`, ['read Memoria/Indice.md', 'write Memoria/Dos.md']],
    ['grep en una carpeta', () => `grep -rn "hola" "${b('Memoria')}" --include=*.md`, ['search Memoria']],
    ['ls', () => `ls -la "${b('Memoria')}"`, ['search Memoria']],
    ['comodin', () => `cat ${b('Memoria')}/*.md`, ['search Memoria']],
    ['python que lee', () => `python - <<'EOF'\nprint(open(r'${w('Memoria', 'Indice.md')}').read())\nEOF`, ['read Memoria/Indice.md']],
    ['python que escribe', () => `python3 <<'EOF'\np='${b('Memoria', 'Indice.md')}'\nopen(p,'w').write('x')\nEOF`, ['write Memoria/Indice.md']],
    ['node -e', () => `node -e "console.log(require('fs').readFileSync('${b('Memoria', 'Indice.md')}','utf8'))"`, ['read Memoria/Indice.md']],
  ];
  it.each(bash)('Bash: %s', async (_n, cmd, esperado) => {
    const r = runHook({ tool_name: 'Bash', cwd: dir, tool_input: { command: cmd() } });
    expect(r).toMatchObject({ code: 0, stdout: '' });
    const evs = await lines();
    expect(evs.map((e) => `${e.kind} ${e.path}`)).toEqual(esperado);
    expect(evs.every((e) => e.tool === 'Bash')).toBe(true);
  });

  const ps: [string, () => string, string[]][] = [
    ['Get-Content', () => `Get-Content -Path "${w('Memoria', 'Indice.md')}" -TotalCount 5 -Encoding utf8`, ['read Memoria/Indice.md']],
    ['variable y lista', () => `$v = '${w('Memoria')}'; gc "$v\\Indice.md","$v\\Dos.md"`, ['read Memoria/Indice.md', 'read Memoria/Dos.md']],
    ['asignar lo leido', () => `$t = Get-Content '${w('Memoria', 'Indice.md')}' -Raw`, ['read Memoria/Indice.md']],
    ['Set-Content', () => `Set-Content -LiteralPath '${w('Memoria', 'Indice.md')}' -Value 'clave secreta'`, ['write Memoria/Indice.md']],
    ['here-string a Out-File', () => `@'\nGet-Content "${w('Memoria', 'Dos.md')}"\nit's\n'@ | Out-File -FilePath "${w('Memoria', 'Indice.md')}"`, ['write Memoria/Indice.md']],
    ['Select-String', () => `Select-String -Path '${w('Memoria')}\\*.md' -Pattern 'x'`, ['search Memoria']],
    ['Set-Location y Get-ChildItem', () => `Set-Location '${w('Memoria')}'; Get-ChildItem`, ['search Memoria']],
  ];
  it.each(ps)('PowerShell: %s', async (_n, cmd, esperado) => {
    const r = runHook({ tool_name: 'PowerShell', cwd: dir, tool_input: { command: cmd() } });
    expect(r).toMatchObject({ code: 0, stdout: '' });
    expect((await lines()).map((e) => `${e.kind} ${e.path}`)).toEqual(esperado);
  });

  it.each<[string, () => string]>([
    ['solo menciona la nota', () => `echo "${b('Memoria', 'Indice.md')}"`],
    ['esta en un comentario', () => `true # cat "${b('Memoria', 'Indice.md')}"`],
    ['no es una nota', () => `cat "${b('Memoria', 'datos.txt')}"`],
    ['la nota no existe', () => `cat "${b('Memoria', 'Nada.md')}"`],
    ['fuera de la boveda', () => `cat "${b('..', 'Fuera.md')}" /dev/null //servidor/x/Nota.md`],
    ['git', () => `git commit -m "docs: ${b('Memoria', 'Indice.md')}"`],
    ['comillas sin cerrar', () => `cat "${b('Memoria', 'Indice.md')}`.replace('cat', 'printf')],
    ['vacio', () => ''],
  ])('Bash no anota si %s', async (_n, cmd) => {
    await writeFile(join(dir, 'Fuera.md'), 'x', 'utf8');
    const r = runHook({ tool_name: 'Bash', cwd: dir, tool_input: { command: cmd() } });
    expect(r.code).toBe(0);
    expect(await lines()).toEqual([]);
  });

  it('un filtro tras una tuberia no cuenta como busqueda en la carpeta actual', async () => {
    runHook({ tool_name: 'Bash', cwd: vault, tool_input: { command: 'npm test | grep -i error | head -5' } });
    expect(await lines()).toEqual([]);
  });

  it('no guarda el texto del comando', async () => {
    runHook({ tool_name: 'Bash', cwd: dir, tool_input: { command: `TOKEN=supersecreto cat "${b('Memoria', 'Indice.md')}"` } });
    expect(await lines()).toHaveLength(1);
    expect(await readFile(jsonl, 'utf8')).not.toContain('supersecreto');
  });

  it('un comando con muchas notas anota como mucho 8', async () => {
    const notas = Array.from({ length: 12 }, (_, i) => `N${i}.md`);
    for (const n of notas) await writeFile(join(vault, n), 'x', 'utf8');
    runHook({ tool_name: 'Bash', cwd: vault, tool_input: { command: `cat ${notas.join(' ')}` } });
    expect(await lines()).toHaveLength(8);
  });

  it('un comando enorme termina enseguida', () => {
    const t = Date.now();
    const r = runHook({ tool_name: 'Bash', cwd: dir, tool_input: { command: 'echo "$A{" \\'.repeat(100_000) } });
    expect(r.code).toBe(0);
    expect(Date.now() - t).toBeLessThan(2500);
  });
});

describe('Lector de actividad: parseActivityLine', () => {
  it('acepta una linea valida y devuelve solo los campos del contrato', () => {
    const ev = parseActivityLine(JSON.stringify({ ts: '2026-10-24T10:00:00.000Z', kind: 'search', path: '', tool: 'Grep', extra: 1 }));
    expect(ev).toEqual({ ts: '2026-10-24T10:00:00.000Z', kind: 'search', path: '', tool: 'Grep' });
  });

  it.each([
    ['JSON roto', '{"ts":'],
    ['no es un objeto', '[1,2]'],
    ['kind desconocido', line({ kind: 'delete' as SpiderEvent['kind'] }).trim()],
    ['path con ..', line({ path: '../fuera.md' }).trim()],
    ['path con .. en medio', line({ path: 'Memoria/../../x.md' }).trim()],
    ['path absoluto', line({ path: 'C:/Windows/x.md' }).trim()],
    ['path demasiado largo', line({ path: 'a'.repeat(500) + '.md' }).trim()],
    ['path que no es texto', JSON.stringify({ ts: new Date().toISOString(), kind: 'read', path: 3, tool: 'Read' })],
    ['ts invalido', line({ ts: 'ayer' }).trim()],
    ['path con caracteres de control', line({ path: 'Memoria/a\u001b[31m.md' }).trim()],
    ['path con DEL', line({ path: 'Memoria/a\u007f.md' }).trim()],
    ['tool con simbolos', line({ tool: 'Read<script>' }).trim()],
    ['tool demasiado largo', line({ tool: 'A'.repeat(33) }).trim()],
    ['tool vacio', line({ tool: '' }).trim()],
  ])('rechaza %s', (_name, raw) => {
    expect(parseActivityLine(raw)).toBeNull();
  });
});

describe('Lector de actividad: ActivityFeed', () => {
  let feed: ActivityFeed;
  let stop: () => void;
  let got: SpiderEvent[];

  beforeEach(async () => {
    await mkdir(dirname(jsonl), { recursive: true });
    got = [];
  });

  afterEach(() => {
    stop?.();
  });

  it('carga el historial y detecta las lineas nuevas', async () => {
    await writeFile(jsonl, line({ path: 'A.md' }) + line({ path: 'B.md' }), 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe((e) => got.push(e));
    await feed.ready();
    expect(feed.recent().map((e) => e.path)).toEqual(['A.md', 'B.md']);
    await appendFile(jsonl, line({ path: 'C.md', kind: 'write' }), 'utf8');
    await waitFor(() => got.length === 1);
    expect(got[0]).toMatchObject({ path: 'C.md', kind: 'write' });
  });

  it('el historial devuelve como mucho los ultimos 30', async () => {
    await writeFile(jsonl, Array.from({ length: 40 }, (_, i) => line({ path: `N${i}.md` })).join(''), 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe(() => {});
    await feed.ready();
    const recent = feed.recent(30);
    expect(recent).toHaveLength(30);
    expect(recent[0]!.path).toBe('N10.md');
    expect(recent.at(-1)!.path).toBe('N39.md');
  });

  it('ignora las lineas invalidas', async () => {
    await writeFile(jsonl, '', 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe((e) => got.push(e));
    await feed.ready();
    await appendFile(jsonl, 'no es json\n' + line({ path: '../fuera.md' }) + line({ kind: 'x' as SpiderEvent['kind'] }) + line({ path: 'Buena.md' }), 'utf8');
    await waitFor(() => got.length >= 1);
    await new Promise((r) => setTimeout(r, 150));
    expect(got.map((e) => e.path)).toEqual(['Buena.md']);
  });

  it('une una linea escrita en dos trozos', async () => {
    await writeFile(jsonl, '', 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe((e) => got.push(e));
    await feed.ready();
    const full = line({ path: 'Partida.md' });
    await appendFile(jsonl, full.slice(0, 20), 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    expect(got).toEqual([]);
    await appendFile(jsonl, full.slice(20), 'utf8');
    await waitFor(() => got.length === 1);
    expect(got[0]!.path).toBe('Partida.md');
  });

  it('aguanta que el archivo se trunque y sigue leyendo', async () => {
    await writeFile(jsonl, line({ path: 'Vieja1.md', ts: '2026-10-24T10:00:00.000Z' }) + line({ path: 'Vieja2.md', ts: '2026-10-24T10:00:01.000Z' }), 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe((e) => got.push(e));
    await feed.ready();
    await writeFile(jsonl, '', 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    await appendFile(jsonl, line({ path: 'Tras.md', ts: '2026-10-24T10:00:02.000Z' }), 'utf8');
    await waitFor(() => got.length === 1);
    expect(got.map((e) => e.path)).toEqual(['Tras.md']);
  });

  it('tras el recorte del hook no repite eventos ya emitidos', async () => {
    const t = (s: number) => `2026-10-24T10:00:${String(s).padStart(2, '0')}.000Z`;
    await writeFile(jsonl, [1, 2, 3, 4].map((s) => line({ path: `E${s}.md`, ts: t(s) })).join(''), 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe((e) => got.push(e));
    await feed.ready();
    // El hook reescribe el archivo con las ultimas lineas mas la nueva (queda mas corto).
    await writeFile(jsonl, [4].map((s) => line({ path: `E${s}.md`, ts: t(s) })).join('') + line({ path: 'E5.md', ts: t(5) }), 'utf8');
    await waitFor(() => got.length >= 1);
    await new Promise((r) => setTimeout(r, 150));
    expect(got.map((e) => e.path)).toEqual(['E5.md']);
  });

  it('si llegan de golpe mas de 1 MB, salta al final y solo emite la cola', async () => {
    await writeFile(jsonl, '', 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe((e) => got.push(e));
    await feed.ready();
    const n = 6000;
    const t0 = Date.parse('2026-10-24T10:00:00.000Z');
    await appendFile(jsonl, Array.from({ length: n }, (_, i) => line({ path: `Lote/${i}-${'z'.repeat(150)}.md`, ts: new Date(t0 + i).toISOString() })).join(''), 'utf8');
    await waitFor(() => got.at(-1)?.path.startsWith(`Lote/${n - 1}-`));
    await new Promise((r) => setTimeout(r, 150));
    expect(got.length).toBeLessThan(n);
    expect(got.length).toBeGreaterThan(30);
    // Lo emitido es la cola, en orden y sin huecos.
    const idx = got.map((e) => Number(e.path.slice(5).split('-')[0]));
    expect(idx).toEqual(Array.from({ length: idx.length }, (_, i) => n - idx.length + i));
  });

  it('funciona aunque el archivo aun no exista', async () => {
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    stop = feed.subscribe((e) => got.push(e));
    await feed.ready();
    expect(feed.recent()).toEqual([]);
    await writeFile(jsonl, line({ path: 'Primera.md' }), 'utf8');
    await waitFor(() => got.length === 1);
    expect(got[0]!.path).toBe('Primera.md');
  });

  it('para el vigilante al irse el ultimo suscriptor', async () => {
    await writeFile(jsonl, '', 'utf8');
    feed = createActivityFeed(jsonl, { pollMs: 50 });
    const a = feed.subscribe(() => {});
    const b = feed.subscribe(() => {});
    await feed.ready();
    expect(feed.running).toBe(true);
    a();
    expect(feed.running).toBe(true);
    b();
    expect(feed.running).toBe(false);
    stop = () => {};
  });

  it('activityFeed comparte un solo lector por archivo', () => {
    expect(activityFeed(jsonl)).toBe(activityFeed(jsonl));
  });
});

describe('Ruta GET /api/vault/activity (SSE)', () => {
  let app: Hono;

  beforeEach(async () => {
    await mkdir(dirname(jsonl), { recursive: true });
    await writeFile(jsonl, Array.from({ length: 35 }, (_, i) => line({ path: `N${i}.md` })).join(''), 'utf8');
    app = createApp(
      createContext(
        loadConfig({
          databasePath: ':memory:',
          vaultPath: vault,
          vaultExclude: ['Copias'],
          vaultActivityPath: jsonl,
          ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 2 },
        }),
      ),
      { ai: null },
    );
  });

  /** Lee del stream hasta tener un mensaje SSE completo que contenga `needle`. */
  async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, needle: string, acc = { text: '' }) {
    const dec = new TextDecoder();
    while (!acc.text.includes(needle) || !acc.text.slice(acc.text.indexOf(needle)).includes('\n\n')) {
      const { value, done } = await reader.read();
      if (done) break;
      acc.text += dec.decode(value, { stream: true });
    }
    return acc.text;
  }

  it('responde text/event-stream y envia el historial de los ultimos 30 eventos', async () => {
    const res = await app.request('/api/vault/activity', { headers: { host: 'localhost:4310' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const text = await readUntil(reader, 'event: backlog');
    const block = text.slice(text.indexOf('event: backlog')).split('\n\n')[0]!;
    const data = JSON.parse(block.split('\n').find((l) => l.startsWith('data: '))!.slice(6)) as SpiderEvent[];
    expect(data).toHaveLength(30);
    expect(data.at(-1)!.path).toBe('N34.md');
    await reader.cancel();
  });

  it('envia event: spider por cada linea nueva y libera el lector al cerrar', async () => {
    const res = await app.request('/api/vault/activity', { headers: { host: 'localhost:4310' } });
    const reader = res.body!.getReader();
    const acc = { text: '' };
    await readUntil(reader, 'event: backlog', acc);
    await appendFile(jsonl, line({ path: 'Nueva.md', kind: 'write', tool: 'Edit' }), 'utf8');
    const text = await readUntil(reader, 'event: spider', acc);
    const block = text.slice(text.indexOf('event: spider')).split('\n\n')[0]!;
    const ev = JSON.parse(block.split('\n').find((l) => l.startsWith('data: '))!.slice(6)) as SpiderEvent;
    expect(ev).toMatchObject({ path: 'Nueva.md', kind: 'write', tool: 'Edit' });
    expect(activityFeed(jsonl).running).toBe(true);
    await reader.cancel();
    await waitFor(() => !activityFeed(jsonl).running);
  });

  it('como mucho 20 conexiones a la vez: la siguiente recibe 503 con { error }', async () => {
    const open: ReadableStreamDefaultReader<Uint8Array>[] = [];
    try {
      for (let i = 0; i < 20; i++) {
        const res = await app.request('/api/vault/activity', { headers: { host: 'localhost:4310' } });
        expect(res.status).toBe(200);
        const reader = res.body!.getReader();
        await readUntil(reader, 'event: backlog');
        open.push(reader);
      }
      const extra = await app.request('/api/vault/activity', { headers: { host: 'localhost:4310' } });
      expect(extra.status).toBe(503);
      expect(((await extra.json()) as { error: string }).error).toBeTruthy();
    } finally {
      for (const r of open) await r.cancel();
    }
    // Al cerrarse, se liberan los huecos.
    await waitFor(async () => {
      const res = await app.request('/api/vault/activity', { headers: { host: 'localhost:4310' } });
      const ok = res.status === 200;
      await res.body?.cancel();
      return ok;
    });
  });

  it('va detras del inicio de sesion', async () => {
    const res = await app.request('/api/vault/activity', { headers: { host: 'localhost:4310', 'x-forwarded-for': '100.64.0.7' } });
    expect(res.status).toBe(401);
  });
});
