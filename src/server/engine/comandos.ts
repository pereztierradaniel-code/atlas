// Riesgo de una orden de consola. Dos listas:
// - PROHIBIDO: borra en bloque o destruye trabajo; no se ejecuta aunque Dani pulse «Permitir».
// - DELICADO: puede ser legítimo, pero lo decide Dani siempre, aunque el piso esté en nivel «todo».
// Es una red de seguridad por patrones, no una caja fuerte: un programa propio puede borrar sin que se vea aquí.

export type RiesgoComando = 'prohibido' | 'delicado' | 'normal';

/** Principio de una orden: inicio del texto, espacio, separador o apertura de bloque o comillas. */
const INI = String.raw`(?:^|[\s;|&({"'])`;
/**
 * Posición segura de orden (no vale un espacio suelto). Para nombres cortos que también son palabras: «del»
 * sale en cualquier texto en español.
 */
const ORDEN = String.raw`(?:^|[\n;&({]|\|\||(?:\/+[ck]|\s-c|\s-Command|\b(?:do|then|else|sudo|env|call|powershell|pwsh)(?:\.exe)?)(?=[\s"']))[\s"']*`;
/** El resto de la misma orden (sin saltar a la siguiente). */
const RESTO = String.raw`[^\n;|&]*`;
/** Carpeta delante del programa (`/bin/rm`). */
const RUTA = String.raw`(?:[^\s;|&"'(){}]*[\\/])?`;
const BORRAR = '(?:Remove-Item|ri|rm|rd|rmdir|del|erase)';
/** Cualquier orden de borrar, cada una en la posición que le toca. */
const BORRA = String.raw`(?:${INI}${RUTA}(?:Remove-Item|rm|rmdir)|${ORDEN}(?:ri|rd|del|erase))(?:\.exe)?`;
/** `rm` de verdad: el de git, docker o npm no borra carpetas del disco a ciegas. */
const RM = String.raw`${INI}${RUTA}(?<!\b(?:git|docker|podman|container|image|volume|npm|pnpm|yarn) )rm(?:\.exe)?(?=\s)`;
const VALOR = String.raw`(?:"[^"]*"|'[^']*'|[^\s"']\S*)`;
/** `git` con sus opciones globales delante de la suborden (`git -C carpeta push`). */
const GIT = String.raw`\b[gG][iI][tT](?:\.exe)?(?:\s+(?:(?:-[Cc]|--(?:git-dir|work-tree|namespace))\s+${VALOR}|--[\w-]+(?:=\S+)?))*\s+`;
/** `git restore --staged` solo toca el índice: no pierde trabajo (salvo que lleve también --worktree). */
const SOLO_INDICE = String.raw`(?!(?=${RESTO}(?:--staged|\s-S\b))(?!${RESTO}(?:--worktree|\s-\w*W)))`;
const BAJAR = '(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)';
const ARCHIVO = String.raw`[^\s"'-][^\s"']*\.(?:[cm]?[jt]sx?|css|html?|json|md|py|sql|toml|ya?ml|txt|sh|ps1|cmd|svg|csv)(?=\s|["']|$)`;

const re = (s: string, flags = 'i') => new RegExp(s, flags);

/** Archivos con secretos (no los de ejemplo ni `process.env`, que es código). */
const SECRETOS = /(?<!\b(?:process|meta))\.env\b(?!\.(?:example|sample|template)\b)|\.ssh\b|credentials/i;

const PROHIBIDO: RegExp[] = [
  // Borrado recursivo, con las opciones delante o detrás de la ruta.
  re(String.raw`${RM}${RESTO}\s(?:-[rfidv]*r[rfidv]*(?=[\s"')}]|$)|--(?:recursive|no-preserve-root)\b)`),
  // PowerShell acepta cualquier abreviatura de -Recurse (-r, -rec…).
  re(String.raw`(?<!\b(?:git|docker|npm|pnpm|yarn))${BORRA}(?=\s)${RESTO}\s-r(?:e(?:c(?:u(?:r(?:se?)?)?)?)?)?\b`),
  /\b(?:Remove-Item|rm|ri)\s[^\n]*\s-Recurse\b/i,
  re(String.raw`(?:${INI}rmdir|${ORDEN}(?:rd|del|erase))(?:${RESTO}\s)?(?:/+\w)*/+[sq]\b`),
  // Borrar todo lo que venga de una lista.
  re(String.raw`\|\s*(?:(?:%|ForEach-Object|foreach)\s*(?:-Process\s*)?\{?\s*)?${BORRAR}(?=\s*(?:$|[\n;|&})("'$-]))`),
  re(String.raw`\bxargs\b(?:${RESTO}\s)?${RUTA}(?:Remove-Item|rm|rmdir|unlink|shred|del)\b`),
  re(String.raw`\|\s*(?:%|ForEach-Object|foreach)[^\n|]*(?:\$_\.Delete\s*\(|\sDelete\b)`),
  /\.Delete\s*\(\s*\$true/i,
  re(String.raw`\bfind\b[^\n|]*\s-(?:delete\b|(?:exec|execdir|ok|okdir)\s+${RUTA}(?:(?:ba|z|da)?sh\s+-c\s+["']?\s*${RUTA})?(?:rm|rmdir|shred|unlink)\b)`),
  re(String.raw`\brobocopy\b${RESTO}/(?:MIR|PURGE|MOVE|MOV)\b`),
  /(?:^|[\n;|&]\s*|\b(?:npx|bunx|pnpm|yarn)\s+(?:(?:-\S+|dlx|exec)\s+)*)rimraf\s/i,
  /\brmtree\s*\(/i,
  /\brm(?:dir)?(?:Sync)?\s*\([^\n]*recursive\s*:\s*true/i,
  /\bDirectory\]?::Delete\b/i,
  // Git: lo que tira cambios sin guardar o reescribe el remoto.
  re(String.raw`${GIT}reset\b${RESTO}--(?:hard|merge)\b`, ''),
  re(String.raw`${GIT}clean\b${RESTO}\s(?:-\w*f|--force\b)`, ''),
  re(String.raw`${GIT}(?:checkout|switch)\b${RESTO}\s(?:-\w*f\w*(?=\s|$)|--force\b|--discard-changes\b)`, ''),
  re(String.raw`${GIT}checkout\b${RESTO}\s(?:\.\/?|:\/)(?=\s|["']|$)`, ''),
  re(String.raw`${GIT}restore\b${SOLO_INDICE}${RESTO}\s(?:\.\/?|:\/)(?=\s|["']|$)`, ''),
  re(String.raw`${GIT}push\b${RESTO}(?:--(?:force|delete|mirror|prune)|\s-\w*[fd]\w*(?=\s|$)|\s\+\S|\s:\S)`, ''),
  re(String.raw`${GIT}branch\b${RESTO}\s(?:-\w*D\w*\b|-\w*(?:d\w*f|f\w*d)\w*\b|--delete\s+--force\b|--force\s+--delete\b)`, ''),
  re(String.raw`${GIT}(?:stash\s+clear|reflog\s+(?:expire|delete)|update-ref\s+-d|filter-branch)\b`, ''),
  re(String.raw`${GIT}worktree\s+remove\b${RESTO}\s(?:-f|--force)\b`, ''),
  // Sistema y discos.
  re(String.raw`${INI}format(?:\.com)?\s+[a-z]:`),
  /\breg(\.exe)?\s+(delete|add)\b/i,
  re(String.raw`${ORDEN}${RUTA}shutdown\b`),
  /\b(Restart-Computer|Stop-Computer)\b/i,
  /\b(Set-ExecutionPolicy|bcdedit|diskpart|cipher\s+\/w)\b/i,
  /\b(?:Clear-RecycleBin|Format-Volume|Clear-Disk|Remove-Partition|mkfs(?:\.\w+)?)\b/i,
  /\b(?:vssadmin|wbadmin)\s+delete\b/i,
  // Descargar y ejecutar a ciegas.
  re(String.raw`\b${BAJAR}\b[^\n]*\|\s*(?:(?:sudo|env)\s+)*${RUTA}(?:(?:sh|bash|zsh|iex|Invoke-Expression|powershell|pwsh)\b|(?:python3?|node)\s*-?\s*(?:$|[;&|]))`),
  re(String.raw`(?:\b(?:(?:ba|z|da)?sh|source|eval)\b|(?:^|[\n;&]\s*)\.\s)[^\n]*[(${'`'}]\s*${BAJAR}\b`),
  re(String.raw`\b(?:iex|Invoke-Expression)\b[^\n]*(?:\b${BAJAR}\b|DownloadString)`),
];

const DELICADO: RegExp[] = [
  // Borrar con comodín o variable: no se ve cuánto se lleva por delante.
  re(String.raw`(?:${BORRA}|${INI}${RUTA}unlink)(?=\s)${RESTO}[*?$]`),
  // Forzado, o el `rm` propio de git, docker o npm.
  re(String.raw`${INI}${RUTA}rm(?:\.exe)?(?=\s)${RESTO}\s(?:-[rfidv]*[rf][rfidv]*(?=[\s"')}]|$)|--(?:recursive|force)\b)`),
  re(String.raw`\brsync\b${RESTO}\s--del`),
  /\b(?:Clear-Content|shred|truncate)\b/i,
  re(String.raw`${GIT}checkout\b${RESTO}\s--\s`, ''),
  re(String.raw`${GIT}checkout\b(?!${RESTO}\s-[bB]\b)${RESTO}\s${ARCHIVO}`, ''),
  re(String.raw`${GIT}restore\b${SOLO_INDICE}`, ''),
  re(String.raw`${GIT}(?:branch\b${RESTO}\s(?:-d|--delete|-f|--force)\b|stash\s+drop\b|rebase\b|worktree\s+remove\b)`, ''),
  re(String.raw`\b(?:powershell|pwsh)(?:\.exe)?\b${RESTO}\s-(?:e|ec|en|enc\w*)\b`),
  /\b(?:Invoke-Expression|iex)\b/i,
  /\b(?:sudo|runas|schtasks|Register-ScheduledTask|taskkill|Stop-Process)\b/i,
  /\b(?:DROP\s+(?:TABLE|DATABASE)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i,
  /\b(?:npm|pnpm|yarn)\s+publish\b/i,
];

/** Más largo que esto no se analiza entero (podría parar el servidor): se mira el principio y se pregunta. */
const MAX_ORDEN = 60_000;
const MAX_LINEA = 4_000;

/** Dentro de comillas dobles o de un heredoc sin comillas, `$(…)` y los acentos graves sí se ejecutan. */
const ejecuta = (t: string) => /\$\(|`/.test(t);

/** Quita los textos que no se ejecutan: lo que se guarda con `cat <<EOF` y el mensaje de un commit. */
function sinTextos(orden: string): string {
  return orden
    .replace(/(\b(?:cat|tee)\b[^\n|]{0,300}<<-?\s*(["']?)(\w+)\2[^\n|]*)\n([\s\S]*?)\n[ \t]*\3(?=[\s)"';]|$)/g, (todo, cabecera: string, comilla: string, _m: string, cuerpo: string) =>
      />\(/.test(cabecera) || (!comilla && ejecuta(cuerpo)) ? todo : cabecera)
    .replace(/(\bgit\b[^\n;|&]{0,200}?\bcommit\b[^\n;|&]{0,200}?\s(?:-\w*m|--message)[ =]?)(@'\n[\s\S]*?\n'@|"[^"]*"|'[^']*')/g, (todo, antes: string, texto: string) =>
      texto.startsWith('"') && ejecuta(texto) ? todo : `${antes}x`);
}

/** Lo que se busca con grep o rg no se ejecuta (los secretos se miran antes de quitarlo). */
function sinBusquedas(orden: string): string {
  return orden.replace(/(?:^|(?<=[\n;|&]\s?))(?:grep|egrep|rg|Select-String|sls)(?=\s)(?:"[^"]*"|'[^']*'|[^"'\n;|&])*/gi, (trozo) =>
    trozo.replace(/"[^"]*"|'[^']*'/g, (t) => (t.startsWith('"') && ejecuta(t) ? t : 'x')));
}

/** Riesgo de una sola línea, mirando también cómo quedaría sin comillas ni escapes (`rm "-rf"`, `r^m`). */
function riesgoDeLinea(linea: string): RiesgoComando {
  const mirada = sinBusquedas(linea.slice(0, MAX_LINEA));
  const formas = [mirada, mirada.replace(/["'`^]/g, '')];
  if (formas.some((f) => PROHIBIDO.some((p) => p.test(f)))) return 'prohibido';
  if (linea.length > MAX_LINEA || formas.some((f) => DELICADO.some((p) => p.test(f)))) return 'delicado';
  return 'normal';
}

/** Clasifica una orden de consola (puede tener varias líneas). */
export function riesgoDeComando(orden: string): RiesgoComando {
  const corta = orden.slice(0, MAX_ORDEN).replace(/\r\n/g, '\n');
  // Las líneas partidas con \, ` o ^ se unen; los espacios repetidos se quedan en uno.
  const limpia = sinTextos(corta).replace(/[\\`^][ \t]*\n/g, ' ').replace(/[^\S\n]+/g, ' ');
  if (SECRETOS.test(limpia)) return 'prohibido';
  const riesgos = limpia.split('\n').map(riesgoDeLinea);
  if (riesgos.includes('prohibido')) return 'prohibido';
  return orden.length > MAX_ORDEN || riesgos.includes('delicado') ? 'delicado' : 'normal';
}
