import { describe, expect, it } from 'vitest';
import { construirArranque, type Ejecutables } from '../src/server/terminales/proveedores';
import { argumentosCodex, NOMBRES_SECRETOS, permisosOpencode, reglasClaude } from '../src/server/terminales/secretos';

const E: Ejecutables = { claude: 'claude.exe', node: 'node.exe', codexJs: 'codex.js', opencode: 'opencode.exe', powershell: 'powershell.exe' };
const ENV = '.' + 'env';

describe('bloqueo de archivos de secretos', () => {
  it('Claude: deniega leer .env, claves y credenciales en cualquier subcarpeta y las de la carpeta personal', () => {
    const r = reglasClaude();
    expect(r).toContain(`Read(**/${ENV})`);
    expect(r).toContain(`Read(**/${ENV}.*)`);
    expect(r).toContain('Read(**/*.pem)');
    expect(r).toContain('Read(~/.ssh/**)');
    expect(r).toContain('Read(~/.codex/auth.json)');
    expect(r.every((x) => x.startsWith('Read('))).toBe(true);
  });

  it('Codex: perfil que lee todo menos los secretos y solo escribe en el proyecto y temporales', () => {
    const a = argumentosCodex();
    expect(a[0]).toBe('-c');
    expect(a[1]).toBe('default_permissions="seguro"');
    const fs = a[3]!;
    expect(a[2]).toBe('-c');
    expect(fs.startsWith('permissions.seguro.filesystem={')).toBe(true);
    expect(fs).toContain('":root"="read"');
    expect(fs).toContain('":workspace_roots"={"."="write"');
    for (const n of NOMBRES_SECRETOS) expect(fs).toContain(`"**/${n}"="none"`);
    expect(fs).toContain('"~/.codex/auth.json"="none"');
    // Nunca se da escritura fuera del proyecto.
    expect(fs.match(/"write"/g)).toHaveLength(2);
  });

  it('OpenCode: lectura permitida salvo los secretos', () => {
    const read = (permisosOpencode().permission as { read: Record<string, string> }).read;
    expect(read['*']).toBe('allow');
    expect(read[`*${ENV}`]).toBe('deny');
    expect(read[`*${ENV}.*`]).toBe('deny');
    expect(read['*.pem']).toBe('deny');
    expect(read['*/.aws/*']).toBe('deny');
    expect(read['*/.ssh/*']).toBe('deny');
    expect(read['*/.codex/auth.json']).toBe('deny');
  });

  it('las tres CLIs lo llevan siempre, también sin perfil; PowerShell no', () => {
    expect(construirArranque('claude-sonnet', E, {}).args).toContain('--settings');
    expect(construirArranque('codex', E, {}).args).toContain('default_permissions="seguro"');
    expect(JSON.parse(construirArranque('oc-deepseek', E, {}).env.OPENCODE_CONFIG_CONTENT!).permission.read[`*${ENV}`]).toBe('deny');
    expect(construirArranque('powershell', E, {}).args).toEqual(['-NoLogo']);
  });
});
