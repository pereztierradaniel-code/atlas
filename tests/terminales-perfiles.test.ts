import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { cargaDelPerfil, leerInventario, leerPerfilGuardado, normalizarPerfil, type FuentesInventario } from '../src/server/terminales/perfiles';
import { construirArranque, type Ejecutables } from '../src/server/terminales/proveedores';
import { PLANTILLAS_PERFIL, type InventarioCarga } from '../src/shared/terminales';
import { argumentosCodex, permisosOpencode, reglasClaude } from '../src/server/terminales/secretos';

/** Lo que lleva toda terminal de Claude: los archivos de secretos no se leen con sus herramientas. */
const SEGURO = { permissions: { deny: reglasClaude() } };

const HOME = 'C:\\home';
const PROY = 'C:\\proyectos\\web';

/** Sistema de archivos falso: ruta → contenido. Las carpetas se deducen de las rutas. */
function fuentes(archivos: Record<string, string>): FuentesInventario {
  return {
    home: HOME,
    leer: (r) => archivos[r] ?? null,
    carpetas: (r) => {
      const pre = r + '\\';
      return [...new Set(Object.keys(archivos).filter((k) => k.startsWith(pre)).map((k) => k.slice(pre.length).split('\\')[0]!))];
    },
    existe: (r) => r in archivos,
  };
}

const ARCHIVOS: Record<string, string> = {
  [join(HOME, '.claude', 'settings.json')]: JSON.stringify({
    enabledPlugins: { 'claude-mem@thedotmack': true, 'agent-skills@addy': true, 'guardian@mis-mods': true, 'telegram@oficial': false },
    hooks: { Stop: [] },
  }),
  [join(HOME, '.claude', 'skills', 'graphify', 'SKILL.md')]: '# graphify',
  [join(HOME, '.claude', 'skills', 'agent-reach', 'SKILL.md')]: '# agent-reach',
  [join(HOME, '.claude', 'skills', 'sin-skill', 'otra.txt')]: 'no es skill',
  [join(HOME, '.claude.json')]: JSON.stringify({
    mcpServers: { obsidian: { type: 'http', url: 'http://x', headers: { Authorization: 'Bearer SECRETO' } } },
    projects: { 'C:/proyectos/web': { mcpServers: { local: {} } } },
  }),
  [join(PROY, '.mcp.json')]: JSON.stringify({ mcpServers: { 'gods-eye-view': { command: 'node' } } }),
  [join(HOME, '.codex', 'config.toml')]: '[mcp_servers.node_repl]\ncommand = "x"\n\n[mcp_servers.node_repl.env]\nA = "b"\n\n[mcp_servers."raro.nombre"]\n  [mcp_servers.con_nota] # comentario\n[plugins."x@y"]\nenabled = true\n',
  [join(HOME, '.config', 'opencode', 'opencode.jsonc')]: '{\n  // comentario\n  "$schema": "https://opencode.ai/config.json",\n  "mcp": { "busca": { "type": "local" }, }, /* otro */\n}',
  // El proyecto enciende telegram (apagado para el usuario) y añade uno propio; el archivo lleva BOM.
  [join(PROY, '.claude', 'settings.local.json')]: '﻿' + JSON.stringify({ enabledPlugins: { 'telegram@oficial': true, 'del-proyecto@p': true } }),
};

const INV = leerInventario(fuentes(ARCHIVOS), PROY);
const ajustes = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1]!) as Record<string, unknown>;

describe('inventario', () => {
  it('lee solo nombres de plugins, skills y MCP de las tres CLIs', () => {
    expect(INV.plugins).toEqual([
      { nombre: 'claude-mem', id: 'claude-mem@thedotmack', activo: true },
      { nombre: 'agent-skills', id: 'agent-skills@addy', activo: true },
      { nombre: 'guardian', id: 'guardian@mis-mods', activo: true },
      { nombre: 'telegram', id: 'telegram@oficial', activo: true },
      { nombre: 'del-proyecto', id: 'del-proyecto@p', activo: true },
    ]);
    expect(INV.skills.sort()).toEqual(['agent-reach', 'graphify']);
    expect(INV.mcp.claude).toEqual(['obsidian', 'local', 'gods-eye-view', 'claude-in-chrome', 'claude.ai']);
    // «raro.nombre» no cabe en un -c: no se ofrece porque no se podría apagar.
    expect(INV.mcp.codex).toEqual(['node_repl', 'con_nota']);
    expect(INV.mcp.opencode).toEqual(['busca']);
    // Nunca sale un valor de la configuración (cabeceras, URLs, órdenes).
    expect(JSON.stringify(INV)).not.toMatch(/SECRETO|http:\/\/x|node"/);
  });

  it('sin archivos devuelve listas vacías salvo los MCP fijos de Claude', () => {
    const vacio = leerInventario(fuentes({}));
    expect(vacio).toEqual({ plugins: [], skills: [], mcp: { claude: ['claude-in-chrome', 'claude.ai'], codex: [], opencode: [] } });
  });
});

describe('normalizarPerfil', () => {
  it('sin perfil es completo (null) y las plantillas se expanden', () => {
    expect(normalizarPerfil(undefined)).toBeNull();
    for (const p of PLANTILLAS_PERFIL) expect(normalizarPerfil(p.id)).toMatchObject({ plantilla: p.id, skillsResto: p.skillsResto });
    expect(() => normalizarPerfil('borrarlo-todo')).toThrow(/no existe/);
  });

  it('acepta un perfil personalizado y rechaza nombres raros o modos desconocidos', () => {
    expect(normalizarPerfil({ plugins: ['claude-mem'], mcp: null, skills: { graphify: 'apagada' }, skillsResto: 'solo-nombre' })).toEqual({
      plantilla: 'personalizado',
      plugins: ['claude-mem'],
      mcp: null,
      skills: { graphify: 'apagada' },
      skillsResto: 'solo-nombre',
    });
    expect(() => normalizarPerfil({ plugins: ['a"; rm -rf /'] })).toThrow();
    expect(() => normalizarPerfil({ mcp: 'todos' })).toThrow();
    expect(() => normalizarPerfil({ skills: { graphify: 'medio' } })).toThrow();
    expect(() => normalizarPerfil({ plugins: Array.from({ length: 101 }, (_, i) => `p${i}`) })).toThrow();
    expect(() => normalizarPerfil([1, 2])).toThrow();
  });

  it('un objeto que nombra una plantilla usa la plantilla, sin mezclar campos', () => {
    expect(normalizarPerfil({ plantilla: 'minimo', plugins: null })).toMatchObject({ plantilla: 'minimo', plugins: [] });
  });

  it('un perfil guardado roto cae a mínimo, nunca a completo', () => {
    expect(leerPerfilGuardado(null)).toBeNull();
    expect(leerPerfilGuardado('{no json')).toMatchObject({ plantilla: 'minimo' });
    expect(leerPerfilGuardado(JSON.stringify({ skills: { x: 'zzz' } }))).toMatchObject({ plantilla: 'minimo' });
    expect(leerPerfilGuardado(JSON.stringify(normalizarPerfil('codigo')))).toMatchObject({ plantilla: 'codigo' });
  });
});

describe('cargaDelPerfil · Claude', () => {
  it('completo solo añade el bloqueo de secretos', () => {
    const solo = { args: ['--settings', JSON.stringify(SEGURO)], env: {}, opencode: {} };
    expect(cargaDelPerfil('claude', null, INV)).toEqual(solo);
    expect(cargaDelPerfil('claude', normalizarPerfil('completo'), INV)).toEqual(solo);
  });

  it('mínimo apaga plugins (menos el guardián), skills, MCP y conectores de claude.ai', () => {
    const c = cargaDelPerfil('claude', normalizarPerfil('minimo'), INV);
    expect(ajustes(c.args)).toEqual({
      // Valor explícito para todos: el ajuste del proyecto no vuelve a encender telegram.
      enabledPlugins: { 'claude-mem@thedotmack': false, 'agent-skills@addy': false, 'guardian@mis-mods': true, 'telegram@oficial': false, 'del-proyecto@p': false },
      skillOverrides: { graphify: 'off', 'agent-reach': 'off' },
      deniedMcpServers: [{ serverName: 'obsidian' }, { serverName: 'local' }, { serverName: 'gods-eye-view' }, { serverName: 'claude-in-chrome' }],
      ...SEGURO,
    });
    expect(c.env).toEqual({ ENABLE_CLAUDEAI_MCP_SERVERS: 'false' });
    // Nunca --strict-mcp-config: quitaría también los MCP de los plugins (la memoria).
    expect(c.args).not.toContain('--strict-mcp-config');
  });

  it('código deja la memoria y las skills de Addy, graphify entero y el resto solo con el nombre', () => {
    const s = ajustes(cargaDelPerfil('claude', normalizarPerfil('codigo'), INV).args);
    expect(s.enabledPlugins).toEqual({ 'claude-mem@thedotmack': true, 'agent-skills@addy': true, 'guardian@mis-mods': true, 'telegram@oficial': false, 'del-proyecto@p': false });
    expect(s.skillOverrides).toEqual({ 'agent-reach': 'name-only' });
  });

  it('un personalizado puede encender un plugin que estaba apagado', () => {
    const p = normalizarPerfil({ plugins: ['claude-mem', 'agent-skills', 'telegram'] });
    expect(ajustes(cargaDelPerfil('claude', p, INV).args).enabledPlugins).toMatchObject({ 'telegram@oficial': true, 'del-proyecto@p': false });
  });

  it('una skill llamada como una propiedad de objeto («constructor») usa el modo por defecto', () => {
    const inv = { ...INV, skills: ['constructor'] };
    expect(ajustes(cargaDelPerfil('claude', normalizarPerfil('minimo'), inv).args).skillOverrides).toEqual({ constructor: 'off' });
  });

  it('investigación deja todos los MCP y no apaga claude.ai', () => {
    const c = cargaDelPerfil('claude', normalizarPerfil('investigacion'), INV);
    expect(c.env).toEqual({});
    expect(ajustes(c.args).deniedMcpServers).toBeUndefined();
  });
});

describe('cargaDelPerfil · Codex, OpenCode y PowerShell', () => {
  it('Codex apaga sus MCP propios con -c, saltando los nombres que no caben en un -c', () => {
    expect(cargaDelPerfil('codex', normalizarPerfil('minimo'), INV).args).toEqual([...argumentosCodex(), '-c', 'mcp_servers.node_repl.enabled=false', '-c', 'mcp_servers.con_nota.enabled=false']);
    expect(cargaDelPerfil('codex', normalizarPerfil({ mcp: ['node_repl', 'con_nota'] }), INV).args).toEqual(argumentosCodex());
  });

  it('OpenCode apaga MCP en su config por sesión', () => {
    expect(cargaDelPerfil('opencode', normalizarPerfil('minimo'), INV).opencode).toEqual({ ...permisosOpencode(), mcp: { busca: { enabled: false } } });
  });

  it('PowerShell no carga nada', () => {
    expect(cargaDelPerfil('powershell', normalizarPerfil('minimo'), INV)).toEqual({ args: [], env: {}, opencode: {} });
  });
});

describe('construirArranque con perfil', () => {
  const E: Ejecutables = { claude: 'claude.exe', node: 'node.exe', codexJs: 'codex.js', opencode: 'opencode.exe', powershell: 'powershell.exe' };
  const inv: InventarioCarga = INV;

  it('Claude lleva --settings y la variable de claude.ai', () => {
    const a = construirArranque('claude-haiku', E, {}, { perfil: normalizarPerfil('minimo'), inventario: inv });
    expect(a.args.slice(0, 3)).toEqual(['--permission-mode', 'default', '--settings']);
    expect(a.env.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false');
  });

  it('el perfil no puede volver a meter una variable prohibida del entorno', () => {
    const a = construirArranque('claude-haiku', E, { ANTHROPIC_API_KEY: 'x' }, { perfil: normalizarPerfil('minimo'), inventario: inv });
    expect(a.env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it('OpenCode mezcla el modelo con lo que apaga el perfil', () => {
    const a = construirArranque('oc-glm', E, {}, { perfil: normalizarPerfil('minimo'), inventario: inv });
    expect(JSON.parse(a.env.OPENCODE_CONFIG_CONTENT!)).toEqual({ ...permisosOpencode(), mcp: { busca: { enabled: false } }, model: 'opencode/glm-5.3-flash-free' });
  });

  it('Codex nunca comprueba actualizaciones y pone las -c antes de resume', () => {
    const a = construirArranque('codex', E, {}, { perfil: normalizarPerfil('minimo'), inventario: inv, sesionCliId: '11111111-2222-3333-4444-555555555555', reanudar: true });
    expect(a.args).toEqual(['codex.js', '-c', 'check_for_update_on_startup=false', ...argumentosCodex(), '-c', 'mcp_servers.node_repl.enabled=false', '-c', 'mcp_servers.con_nota.enabled=false', 'resume', '11111111-2222-3333-4444-555555555555']);
  });
});
