// Resumen de un permiso de terminal para el móvil, con reglas locales: el texto de la terminal no
// sale hacia ningún modelo de IA. Dani aprueba mirando esto, así que ante la duda nunca dice «bajo».

const OCULTO = '«oculto»';

const SECRETOS: [RegExp, string][] = [
  [/\b\d{6,}:[A-Za-z0-9_-]{30,}/g, OCULTO], // token de bot de Telegram
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, OCULTO],
  [/\b(?:gh[pousr]_|github_pat_|xox[abprs]-|AIza|AKIA|hf_|glpat-)[A-Za-z0-9_-]{10,}/g, OCULTO],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, OCULTO], // JWT
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, `$1 ${OCULTO}`],
  [/(\/\/[^/\s:@]+):[^/\s@]+@/g, `$1:${OCULTO}@`], // usuario:clave@ en una URL
  [/\b([A-Z0-9_.-]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CLAVE)[A-Z0-9_.-]*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"';&|]+)/gi, `$1${OCULTO}`],
  [/(--?(?:password|passwd|token|secret|api[-_]?key)(?:\s+|=))("[^"]*"|'[^']*'|\S+)/gi, `$1${OCULTO}`],
];

export function ocultarSecretos(texto: string): string {
  return SECRETOS.reduce((t, [re, por]) => t.replace(re, por), texto);
}

type Nivel = 'alto' | 'medio' | 'bajo' | 'desconocido';

const ALTO: [RegExp, string][] = [
  [/(?:^|[\s;&|(])(?:rm|rmdir|del|erase|rd|shred|Remove-Item|Clear-Content)\s/im, 'borra archivos'],
  [/\bgit\s+(?:push\b[^\n]*(?:--force|\s-f\b)|reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--\s|restore\s|branch\s+-D\b)/i, 'puede perder trabajo de git'],
  [/\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n]*\|\s*(?:sh|bash|zsh|iex|Invoke-Expression|python|node)\b/i, 'descarga algo y lo ejecuta'],
  [/\b(?:Invoke-Expression|iex)\b/i, 'ejecuta texto como código'],
  [/\b(?:sudo|runas|Set-ExecutionPolicy|reg\s+(?:add|delete)|schtasks|Register-ScheduledTask|shutdown|Restart-Computer|Stop-Computer|diskpart|mkfs)\b|\bformat\s+[a-z]:/i, 'cambia el sistema'],
  [/\b(?:DROP\s+(?:TABLE|DATABASE)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i, 'borra datos'],
];

const MEDIO: [RegExp, string][] = [
  [/\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|ci)\b|\b(?:pip3?|pipx|winget|choco|scoop|brew|apt(?:-get)?)\s+install\b|\bnpx\s/i, 'instala o descarga código de terceros'],
  [/\bgit\s+(?:push|commit|merge|rebase|pull)\b|\bgh\s+(?:pr|release|repo)\b/i, 'cambia el repositorio o publica'],
  [/\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|ssh|scp)\b/i, 'se conecta a Internet'],
  [/\.env\b|\bid_(?:rsa|ed25519)\b|\.(?:pem|pfx|p12|key)\b|secret|credential|passw|token|\bclaves?\b|\bprintenv\b|\$env:|\bEnv:/i, 'puede mostrar claves'],
  [/^\s*(?:Edit|Write|Create|Update)(?:\s+file\b|\()|\b(?:make this edit|apply (?:this|these) (?:patch|changes?)|create this file)\b/im, 'modifica archivos'],
];

/** Órdenes que solo listan o dan estado. Leer contenido no cuenta: puede sacar claves. */
const SOLO_LECTURA = /^(?:ls|dir|pwd|wc|git\s+status|git\s+log|Get-ChildItem|Get-Location)(?:\s+[^;&|<>`$()]*)?$/i;
/** Opciones que hacen escribir, ejecutar o volcar contenido a una de esas órdenes. */
const OPCION_PELIGROSA = /--(?:output|ext-diff|exec|textconv|patch)\b|\s-p\b/i;
/** Una sola orden, de solo listar o dar estado, sin encadenar, redirigir ni opciones que escriban. */
export const esSoloLectura = (orden: string): boolean => !/[\r\n]/.test(orden) && SOLO_LECTURA.test(orden.trim()) && !OPCION_PELIGROSA.test(orden);
const PARA: Record<Nivel, string> ={ alto: '🔴', medio: '🟠', bajo: '🟢', desconocido: '⚪' };

const OPCION = /^\s*(?:[❯›>▶●]\s*)?\d[.)]\s+/;
const PREGUNTA = /^\s*(?:do you want|would you like|¿)|\?\s*$/i;
const TITULO = /^\s*(?:bash command|powershell command|command|edit file|write file|create file|read file|fetch)\s*$/i;
const MARCO = /^[\s─━│┃╭╮╰╯┌┐└┘├┤═║╔╗╚╝|-]*$/;

const MAX_COMANDO = 6;
const MAX_ANCHO = 160;

function clasificar(bloque: string, lineas: string[], recortado: boolean): { nivel: Nivel; motivo: string } {
  for (const [re, motivo] of ALTO) if (re.test(bloque)) return { nivel: 'alto', motivo };
  for (const [re, motivo] of MEDIO) if (re.test(bloque)) return { nivel: 'medio', motivo };
  if (!recortado && lineas.length === 1 && SOLO_LECTURA.test(lineas[0]!) && !OPCION_PELIGROSA.test(lineas[0]!))
    return { nivel: 'bajo', motivo: 'solo lista o consulta' };
  return { nivel: 'desconocido', motivo: 'no lo reconozco: míralo antes de aceptar' };
}

/** Dónde empieza lo arriesgado de una línea (lo grave primero); -1 si no se ve nada. */
function posicionRiesgo(linea: string): number {
  for (const [re] of [...ALTO, ...MEDIO]) {
    const m = re.exec(linea);
    if (m) return m.index;
  }
  return -1;
}

/** Una línea larga: principio y final, o principio y el trozo arriesgado si caería en el hueco. */
function acortar(l: string): string {
  if (l.length <= MAX_ANCHO) return l;
  const i = posicionRiesgo(l);
  if (i >= 0) return `${l.slice(0, 40)} … ${l.slice(Math.max(40, i - 20), i + 80)} … ${l.slice(-30)}`;
  return `${l.slice(0, 100)} … ${l.slice(-50)}`;
}

/** Las líneas que se enseñan: las arriesgadas, la primera y la última, y las vecinas si caben. */
function elegirLineas(lineas: string[]): string[] {
  if (lineas.length <= MAX_COMANDO) return lineas.map(acortar);
  const orden = (res: [RegExp, string][]) => lineas.flatMap((l, i) => (res.some(([re]) => re.test(l)) ? [i] : []));
  const n = lineas.length;
  const elegidas = new Set<number>();
  for (const i of [...orden(ALTO).slice(0, 3), 0, n - 1, ...orden(MEDIO), 1, n - 2, 2, n - 3]) {
    if (elegidas.size < MAX_COMANDO) elegidas.add(i);
  }
  const indices = [...elegidas].sort((a, b) => a - b);
  // «…» delante marca que antes de esa línea falta algo.
  return indices.map((i, k) => `${i > (k ? indices[k - 1]! + 1 : 0) ? '… ' : ''}${acortar(lineas[i]!)}`);
}

/** Resumen de 10 líneas como máximo: qué pide (la orden tal cual, sin claves) y qué riesgo tiene. */
export function resumirPermiso(bloque: string): string {
  const todas = bloque.split('\n');
  // Fuera las opciones (salen como botones), los marcos y la pregunta genérica.
  const primeraOpcion = todas.findIndex((l) => OPCION.test(l));
  const cuerpo = (primeraOpcion >= 0 ? todas.slice(0, primeraOpcion) : todas)
    .filter((l) => !MARCO.test(l))
    .map((l) => l.replace(/^\s*[│┃|]\s?|\s*[│┃|]\s*$/g, '').trim())
    .filter(Boolean);
  const pregunta = [...cuerpo].reverse().find((l) => PREGUNTA.test(l));
  // Si hay un título reconocido, lo anterior es salida vieja de la terminal.
  let inicio = -1;
  cuerpo.forEach((l, i) => {
    if (TITULO.test(l)) inicio = i;
  });
  const titulo = inicio >= 0 ? cuerpo[inicio]! : null;
  const lineas = cuerpo.slice(inicio + 1).filter((l) => l !== pregunta);

  // Se oculta sobre el texto entero, antes de recortar, para no partir una clave por la mitad.
  const limpias = lineas.map(ocultarSecretos);
  const recortado = limpias.length > MAX_COMANDO || limpias.some((l) => l.length > MAX_ANCHO);
  const vista = elegirLineas(limpias);

  const { nivel, motivo } = clasificar(bloque, lineas, recortado);
  return [
    `Para: ${titulo ?? (pregunta ? ocultarSecretos(pregunta).slice(0, MAX_ANCHO) : 'seguir con lo que está haciendo')}`,
    ...vista,
    ...(recortado ? ['⚠️ Recortado, NO ves la orden entera: míralo en el PC.'] : []),
    `${PARA[nivel]} Riesgo: ${nivel} (${motivo}).`,
  ].join('\n');
}
