// Archivos que ninguna terminal debe poder leer (claves, tokens, .env…), con la forma de cada CLI.
// - Codex: perfil de permisos del propio Codex; lo aplica el sistema operativo (error EPERM al leer), también
//   si el modelo lanza un comando de consola.
// - Claude: reglas `permissions.deny` (las herramientas Read/Grep/Glob lo rechazan). Los comandos de consola los
//   vigila el plugin «guardian», que va siempre encendido.
// - OpenCode: `permission.read` por patrón (sus herramientas de lectura). OpenCode no tiene aislamiento de
//   consola: un `cat` lanzado por el modelo no lo detiene esta regla.
// Nada de esto lleva claves: solo patrones de nombres.

/** Nombres de archivo que guardan secretos. Se buscan en cualquier subcarpeta del proyecto. */
export const NOMBRES_SECRETOS = ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa*', 'id_ed25519*', 'id_ecdsa*', 'credentials*.json', '.npmrc', '.netrc'] as const;

/** Rutas fuera del proyecto (relativas a la carpeta personal) con claves de las propias CLIs y servicios. */
export const RUTAS_PERSONALES_SECRETAS = ['.ssh', '.aws', '.codex/auth.json', '.claude/.credentials.json', '.local/share/opencode/auth.json'] as const;

/** Reglas `permissions.deny` de Claude Code. */
export function reglasClaude(): string[] {
  return [...NOMBRES_SECRETOS.map((n) => `Read(**/${n})`), ...RUTAS_PERSONALES_SECRETAS.map((r) => `Read(~/${r}/**)`), ...RUTAS_PERSONALES_SECRETAS.map((r) => `Read(~/${r})`)];
}

/** Argumentos `-c` de Codex: perfil «seguro» = leer todo el disco menos los secretos, escribir solo en el proyecto y en temporales. */
export function argumentosCodex(): string[] {
  const personales = RUTAS_PERSONALES_SECRETAS.map((r) => `"~/${r}"="none"`).join(',');
  const proyecto = ['"."="write"', ...NOMBRES_SECRETOS.map((n) => `"**/${n}"="none"`)].join(',');
  const fs = `{":root"="read",":tmpdir"="write",${personales},":workspace_roots"={${proyecto}}}`;
  return ['-c', 'default_permissions="seguro"', '-c', `permissions.seguro.filesystem=${fs}`];
}

/** Trozo de configuración de OpenCode: lectura denegada por patrón. */
export function permisosOpencode(): Record<string, unknown> {
  const read: Record<string, string> = { '*': 'allow' };
  for (const n of NOMBRES_SECRETOS) read[`*${n.startsWith('*') ? n.slice(1) : n}`] = 'deny';
  // Claves de la carpeta personal (la carpeta entera y lo que cuelga de ella).
  for (const r of RUTAS_PERSONALES_SECRETAS) {
    read[`*/${r}`] = 'deny';
    read[`*/${r}/*`] = 'deny';
  }
  return { permission: { read } };
}
