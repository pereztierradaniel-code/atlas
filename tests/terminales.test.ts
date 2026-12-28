import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../src/server/db/db';
import { pareceSecreto, validarCarpeta } from '../src/server/terminales/carpetas';
import { construirArranque, disponibilidad, entornoLimpio, type Ejecutables } from '../src/server/terminales/proveedores';
import { TerminalStore, limpiarNombre } from '../src/server/terminales/sesiones';
import { MAX_SESIONES, PROVIDERS, QUICK_BUTTONS } from '../src/shared/terminales';
import { argumentosCodex, permisosOpencode, reglasClaude } from '../src/server/terminales/secretos';

const E: Ejecutables = {
  claude: 'C:\\bin\\claude.exe',
  node: 'C:\\node\\node.exe',
  codexJs: 'C:\\npm\\codex.js',
  opencode: 'C:\\npm\\opencode.exe',
  powershell: 'C:\\Windows\\powershell.exe',
};
const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('lista de proveedores y botones', () => {
  it('cada botón apunta a un proveedor existente y los ids no se repiten', () => {
    const ids = new Set(QUICK_BUTTONS.map((b) => b.id));
    expect(ids.size).toBe(QUICK_BUTTONS.length);
    for (const b of QUICK_BUTTONS) expect(PROVIDERS.some((p) => p.id === b.proveedor)).toBe(true);
  });
  it('los modelos que registran datos no se marcan aptos para código privado', () => {
    for (const b of QUICK_BUTTONS.filter((x) => x.privacidad === 'registra')) expect(b.aptoPrivado).toBe(false);
  });
});

describe('disponibilidad', () => {
  it('avisa con un mensaje útil del que falta', () => {
    const d = disponibilidad(E, (p) => p !== E.codexJs);
    expect(d.find((x) => x.id === 'claude')!.disponible).toBe(true);
    const codex = d.find((x) => x.id === 'codex')!;
    expect(codex.disponible).toBe(false);
    expect(codex.mensaje).toMatch(/npm i -g @openai\/codex/);
  });
});

describe('construirArranque', () => {
  const base = { PATH: 'x', CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', ANTHROPIC_API_KEY: 'k', CODEX_HOME: 'c' };

  it('quita las marcas de Claude Code y las claves de API, pero no la configuración de otras CLIs', () => {
    expect(entornoLimpio(base)).toEqual({ PATH: 'x', CODEX_HOME: 'c' });
  });
  it('Claude: modo normal de permisos, modelo, id fijado y nunca --bare', () => {
    const a = construirArranque('claude-opus', E, base, { sesionCliId: UUID });
    expect(a.archivo).toBe(E.claude);
    expect(a.args).toEqual(['--permission-mode', 'default', '--settings', JSON.stringify({ permissions: { deny: reglasClaude() } }), '--model', 'claude-opus-5-6', '--session-id', UUID]);
    expect(a.env.CLAUDECODE).toBeUndefined();
    expect(construirArranque('claude-opus', E, base, { sesionCliId: UUID, reanudar: true }).args).toContain('--resume');
    expect(a.args).not.toContain('--bare');
  });
  it('Codex se lanza con node.exe + codex.js y reanuda con resume', () => {
    // Siempre lleva el perfil de permisos que impide leer archivos de secretos.
    const sinAviso = ['-c', 'check_for_update_on_startup=false', ...argumentosCodex()];
    expect(construirArranque('codex', E, base)).toMatchObject({ archivo: E.node, args: [E.codexJs, ...sinAviso] });
    expect(construirArranque('codex', E, base, { sesionCliId: UUID, reanudar: true }).args).toEqual([E.codexJs, ...sinAviso, 'resume', UUID]);
  });
  it('OpenCode: modelo gratis, sesión y skills de Claude apagadas', () => {
    const a = construirArranque('oc-glm', E, base, { sesionCliId: 'ses_abc' });
    // La interfaz de OpenCode 2.x no admite --model: el modelo va en la config por sesión.
    expect(a.args).toEqual(['--standalone', '--session', 'ses_abc']);
    expect(JSON.parse(a.env.OPENCODE_CONFIG_CONTENT!)).toEqual({ ...permisosOpencode(), model: 'opencode/glm-5.3-flash-free' });
    expect(a.env.OPENCODE_DISABLE_CLAUDE_CODE_SKILLS).toBe('1');
  });
  it('rechaza botones desconocidos e ids con argumentos colados', () => {
    expect(() => construirArranque('rm -rf', E, base)).toThrow(/desconocido/);
    expect(() => construirArranque('claude-opus', E, base, { sesionCliId: '--dangerously-skip-permissions' })).toThrow();
    expect(() => construirArranque('oc-glm', E, base, { sesionCliId: 'a b' })).toThrow();
  });
});

describe('validarCarpeta', () => {
  let tmp: string;
  let raiz: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'terminales-'));
    raiz = join(tmp, 'Proyectos');
    mkdirSync(join(raiz, 'web'), { recursive: true });
    mkdirSync(join(tmp, 'fuera'));
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it('acepta una carpeta de proyecto dentro de la raíz', () => {
    const r = validarCarpeta(join(raiz, 'web'), [raiz]);
    expect(r.ok).toBe(true);
    expect(r.avisos).toEqual([]);
  });
  it('rechaza vacía, relativa, de red, inexistente, archivo, la raíz misma y fuera de la raíz', () => {
    writeFileSync(join(raiz, 'web', 'a.txt'), 'x');
    for (const p of ['', 'web', '\\\\servidor\\c', join(raiz, 'no-existe'), join(raiz, 'web', 'a.txt'), raiz, join(tmp, 'fuera'), join(raiz, '..', 'fuera')]) {
      expect(validarCarpeta(p, [raiz]).ok, p).toBe(false);
    }
  });
  it('no deja salir de la raíz con un enlace', () => {
    try {
      symlinkSync(join(tmp, 'fuera'), join(raiz, 'enlace'), 'junction');
    } catch {
      return; // sin permiso para crear enlaces: se salta
    }
    expect(validarCarpeta(join(raiz, 'enlace'), [raiz]).ok).toBe(false);
  });
  it('avisa (sin bloquear) de archivos de secretos a la vista', () => {
    const web = join(raiz, 'web');
    writeFileSync(join(web, '.env'), 'X=1');
    writeFileSync(join(web, '.env.example'), 'X=');
    mkdirSync(join(web, 'config'));
    writeFileSync(join(web, 'config', 'server.key'), 'k');
    const r = validarCarpeta(web, [raiz]);
    expect(r.ok).toBe(true);
    expect(r.avisos).toEqual(['.env', 'config/server.key']);
  });
  it('reconoce nombres de secretos', () => {
    expect(['.env', '.env.local', 'id_rsa', 'a.pem', 'credentials.json', '.npmrc'].every(pareceSecreto)).toBe(true);
    expect(['.env.example', 'README.md', 'keys.ts'].some(pareceSecreto)).toBe(false);
  });
});

describe('TerminalStore', () => {
  let db: DB;
  let store: TerminalStore;
  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new TerminalStore(db);
  });
  afterEach(() => db.close());

  it('crea con los datos del botón y sin columnas de salida', () => {
    const s = store.crear({ botonId: 'oc-deepseek', carpeta: 'C:\\P\\web', nombre: '  mi\nterminal  ' });
    expect(s).toMatchObject({ nombre: 'mi terminal', proveedor: 'opencode', modelo: 'opencode/deepseek-v4.1-flash-free', estado: 'iniciando', modo: 'independiente' });
    const cols = (db.prepare('PRAGMA table_info(terminal_sessions)').all() as { name: string }[]).map((c) => c.name);
    expect(cols.some((c) => /salida|output|buffer/i.test(c))).toBe(false);
  });
  it('estados, fin, renombrar e id de la CLI', () => {
    const s = store.crear({ botonId: 'codex', carpeta: 'C:\\P\\web' });
    expect(store.estado(s.id, 'activa')!.endedAt).toBeNull();
    const fin = store.estado(s.id, 'completada', 0)!;
    expect(fin.endedAt).not.toBeNull();
    expect(fin.exitCode).toBe(0);
    expect(store.renombrar(s.id, '')!.nombre).toBe('Codex');
    expect(store.ponerCliSessionId(s.id, UUID)!.cliSessionId).toBe(UUID);
  });
  it('máximo de sesiones vivas y marcar perdidas al reiniciar', () => {
    for (let i = 0; i < MAX_SESIONES; i++) store.crear({ botonId: 'powershell', carpeta: 'C:\\P\\web' });
    expect(() => store.crear({ botonId: 'powershell', carpeta: 'C:\\P\\web' })).toThrow(/12/);
    expect(store.marcarPerdidas()).toBe(MAX_SESIONES);
    expect(store.vivas()).toEqual([]);
    expect(store.crear({ botonId: 'powershell', carpeta: 'C:\\P\\web' }).estado).toBe('iniciando');
  });
  it('rechaza botones desconocidos y la base rechaza estados inventados', () => {
    expect(() => store.crear({ botonId: 'nada', carpeta: 'C:\\P' })).toThrow();
    const s = store.crear({ botonId: 'powershell', carpeta: 'C:\\P' });
    expect(() => db.prepare('UPDATE terminal_sessions SET estado = ? WHERE id = ?').run('rara', s.id)).toThrow();
  });
  it('limpiarNombre recorta a 60', () => {
    expect(limpiarNombre('x'.repeat(100), 'd')).toHaveLength(60);
  });
});
