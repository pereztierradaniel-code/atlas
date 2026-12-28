// Tipos compartidos de la app de terminales (fase 7 de Atlas).
// La lista de proveedores y botones rápidos es CERRADA: el cliente solo manda el id de un botón,
// nunca un ejecutable ni argumentos libres; el servidor construye la orden a partir de esta lista.

export type ProviderId = 'claude' | 'codex' | 'opencode' | 'powershell';

/** Cuánto razona el modelo: a más esfuerzo, más tokens. Son los niveles de Claude Code y de Codex. */
export const ESFUERZOS = [
  { id: 'low', etiqueta: 'Bajo', uso: 'Lo más rápido y barato: tareas sencillas.' },
  { id: 'medium', etiqueta: 'Medio', uso: 'Equilibrado para el día a día.' },
  { id: 'high', etiqueta: 'Alto', uso: 'Piensa más: código difícil y análisis.' },
  { id: 'xhigh', etiqueta: 'Muy alto', uso: 'Tareas largas y complejas. Gasta bastante más.' },
  { id: 'max', etiqueta: 'Máximo', uso: 'Sin límite: gasta mucho y a veces mejora poco.' },
] as const;
export type Esfuerzo = (typeof ESFUERZOS)[number]['id'];

/** Estados de una sesión (los detecta el gestor de procesos del paso 3). */
export type TerminalStatus =
  | 'iniciando'
  | 'activa'
  | 'esperando'
  | 'permiso'
  | 'completada'
  | 'detenida'
  | 'fallida'
  | 'perdida';

/** Estados en los que el proceso ya no corre. */
export const ESTADOS_FINALES: readonly TerminalStatus[] = ['completada', 'detenida', 'fallida', 'perdida'];

export type TerminalMode = 'independiente' | 'equipo';

/** Qué hace el proveedor con los datos que le mandas (para no usar modelos que guardan código privado). */
export type Privacidad = 'local' | 'no-guarda' | 'revisar' | 'registra';

export interface ProviderConfig {
  id: ProviderId;
  nombre: string;
  /** Texto corto para la tarjeta. */
  descripcion: string;
  /** Si admite elegir modelo con un argumento. */
  admiteModelo: boolean;
  /** Si se puede elegir el esfuerzo del modelo al arrancar. */
  admiteEsfuerzo: boolean;
  /** Si se puede reanudar una conversación (Claude, Codex y OpenCode; PowerShell no). */
  reanudable: boolean;
  /** Qué hacer si no está instalado. */
  instalar: string;
}

export const PROVIDERS: readonly ProviderConfig[] = [
  {
    id: 'claude',
    nombre: 'Claude Code',
    descripcion: 'Agente de Anthropic con tu configuración (claude-mem, graphify, segundo cerebro).',
    admiteModelo: true,
    admiteEsfuerzo: true,
    reanudable: true,
    instalar: 'Instala Claude Code (irm https://claude.ai/install.ps1 | iex) y abre «claude» una vez para iniciar sesión.',
  },
  {
    id: 'codex',
    nombre: 'Codex',
    descripcion: 'Agente de OpenAI (plan gratuito de Dani).',
    admiteModelo: true,
    admiteEsfuerzo: true,
    reanudable: true,
    instalar: 'Instala Codex con «npm i -g @openai/codex» y abre «codex» una vez para iniciar sesión.',
  },
  {
    id: 'opencode',
    nombre: 'OpenCode',
    descripcion: 'Agente abierto con modelos gratis.',
    admiteModelo: true,
    admiteEsfuerzo: false,
    reanudable: true,
    instalar: 'Instala OpenCode con «npm i -g @opencode/cli».',
  },
  {
    id: 'powershell',
    nombre: 'PowerShell',
    descripcion: 'Consola normal de Windows.',
    admiteModelo: false,
    admiteEsfuerzo: false,
    reanudable: false,
    instalar: 'PowerShell viene con Windows: si falta, revisa C:\\Windows\\System32\\WindowsPowerShell.',
  },
];

export interface QuickButton {
  id: string;
  proveedor: ProviderId;
  etiqueta: string;
  /** Modelo exacto que se pasa a la CLI (undefined = el que tenga por defecto). */
  modelo?: string;
  /** Para qué sirve, en una línea. */
  uso: string;
  privacidad: Privacidad;
  /** false = no usar con código privado (se avisa al elegirlo). */
  aptoPrivado: boolean;
}

/** Botones rápidos con el modelo ya elegido. Modelos gratis de OpenCode: ver tasks/terminales-plan.md. */
export const QUICK_BUTTONS: readonly QuickButton[] = [
  { id: 'claude-opus', proveedor: 'claude', etiqueta: 'Claude Opus', modelo: 'claude-opus-5-6', uso: 'Diseño, depuración difícil y tareas largas.', privacidad: 'no-guarda', aptoPrivado: true },
  { id: 'claude-sonnet', proveedor: 'claude', etiqueta: 'Claude Sonnet', modelo: 'claude-sonnet-5-6', uso: 'Código del día a día.', privacidad: 'no-guarda', aptoPrivado: true },
  { id: 'claude-fable', proveedor: 'claude', etiqueta: 'Claude Fable', modelo: 'claude-fable-5-2', uso: 'Lo más complejo y lo visual.', privacidad: 'no-guarda', aptoPrivado: true },
  { id: 'claude-haiku', proveedor: 'claude', etiqueta: 'Claude Haiku', modelo: 'claude-haiku-5-5', uso: 'Rápido y barato: tareas mecánicas.', privacidad: 'no-guarda', aptoPrivado: true },
  { id: 'codex', proveedor: 'codex', etiqueta: 'Codex', uso: 'Revisiones y segunda opinión.', privacidad: 'revisar', aptoPrivado: true },
  { id: 'oc-deepseek', proveedor: 'opencode', etiqueta: 'DeepSeek (gratis)', modelo: 'opencode/deepseek-v4.1-flash-free', uso: 'Código general, depurar, refactorizar.', privacidad: 'no-guarda', aptoPrivado: true },
  { id: 'oc-glm', proveedor: 'opencode', etiqueta: 'GLM (gratis)', modelo: 'opencode/glm-5.3-flash-free', uso: 'Tareas largas con herramientas (varios archivos).', privacidad: 'no-guarda', aptoPrivado: true },
  { id: 'oc-minimax', proveedor: 'opencode', etiqueta: 'MiniMax (gratis)', modelo: 'opencode/minimax-m3.1-flash-free', uso: 'Planificar y tareas de varios pasos.', privacidad: 'revisar', aptoPrivado: false },
  { id: 'oc-mimo', proveedor: 'opencode', etiqueta: 'MiMo (gratis)', modelo: 'opencode/mimo-v2.6-flash-free', uso: 'Preguntas cortas, resúmenes y revisar.', privacidad: 'revisar', aptoPrivado: false },
  { id: 'oc-pickle', proveedor: 'opencode', etiqueta: 'Big Pickle (gratis)', modelo: 'opencode/big-pickle', uso: 'Uso general.', privacidad: 'revisar', aptoPrivado: false },
  { id: 'oc-nemotron', proveedor: 'opencode', etiqueta: 'Nemotron visión (gratis)', modelo: 'opencode/nemotron-3.5-super-vl-free', uso: 'Leer capturas e interfaces.', privacidad: 'registra', aptoPrivado: false },
  { id: 'oc-longcat', proveedor: 'opencode', etiqueta: 'LongCat (gratis)', modelo: 'opencode/longcat-2.5-free', uso: 'Razonamiento (100 peticiones al día).', privacidad: 'revisar', aptoPrivado: false },
  { id: 'powershell', proveedor: 'powershell', etiqueta: 'PowerShell', uso: 'Consola normal.', privacidad: 'local', aptoPrivado: true },
];

export const MAX_SESIONES = 12;
export const MAX_NOMBRE = 60;

export function botonPorId(id: string): QuickButton | undefined {
  return QUICK_BUTTONS.find((b) => b.id === id);
}

export function proveedorPorId(id: string): ProviderConfig | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function esfuerzoValido(proveedor: ProviderId, esfuerzo: string): esfuerzo is Esfuerzo {
  return !!proveedorPorId(proveedor)?.admiteEsfuerzo && ESFUERZOS.some((e) => e.id === esfuerzo);
}

// ---------- perfiles de carga (paso 4) ----------
// Qué plugins, skills y servidores MCP carga cada terminal. El cliente manda una plantilla o una selección
// de NOMBRES; el servidor solo usa los que existen en el inventario de este PC (nunca rutas ni argumentos).

export type PlantillaPerfilId = 'completo' | 'minimo' | 'codigo' | 'investigacion';

/** Cómo se carga una skill personal: entera, solo el nombre (ahorra tokens) o nada. */
export type ModoSkill = 'completa' | 'solo-nombre' | 'apagada';

export interface PerfilCarga {
  plantilla: PlantillaPerfilId | 'personalizado';
  /** Plugins que quedan encendidos, por nombre (la parte antes de «@»). null = los que ya estén activos. */
  plugins: string[] | null;
  /** Servidores MCP que quedan encendidos, por nombre. null = todos. «claude.ai» = los conectores de claude.ai. */
  mcp: string[] | null;
  /** Modo de cada skill personal nombrada; las demás usan `skillsResto`. */
  skills: Record<string, ModoSkill>;
  skillsResto: ModoSkill;
}

export interface PlantillaPerfil extends Omit<PerfilCarga, 'plantilla'> {
  id: PlantillaPerfilId;
  etiqueta: string;
  /** Para qué sirve, en una línea. */
  uso: string;
}

/** Nombre del grupo de conectores de claude.ai (Gmail, Calendar, Docs…) en la lista de MCP. */
export const MCP_CLAUDE_AI = 'claude.ai';
/** El guardián (explica los comandos con permiso) va siempre encendido: es seguridad, no comodidad. */
export const PLUGINS_SIEMPRE = ['guardian'] as const;

export const PLANTILLAS_PERFIL: readonly PlantillaPerfil[] = [
  { id: 'completo', etiqueta: 'Completo', uso: 'Todo lo que tienes instalado, como al abrir la CLI a mano.', plugins: null, mcp: null, skills: {}, skillsResto: 'completa' },
  { id: 'minimo', etiqueta: 'Mínimo', uso: 'Preguntas rápidas: sin plugins, sin MCP y sin skills (gasta menos).', plugins: [], mcp: [], skills: {}, skillsResto: 'apagada' },
  {
    id: 'codigo',
    etiqueta: 'Código',
    uso: 'Programar: memoria, skills de Addy y grafo; sin MCP externos.',
    plugins: ['claude-mem', 'agent-skills', 'enrutador-modelos', 'panel-agentes', 'plan-construye'],
    mcp: [],
    skills: { graphify: 'completa' },
    skillsResto: 'solo-nombre',
  },
  {
    id: 'investigacion',
    etiqueta: 'Investigación',
    uso: 'Buscar en Internet y en tus notas: memoria, agent-reach y todos los MCP.',
    plugins: ['claude-mem'],
    mcp: null,
    skills: { 'agent-reach': 'completa', graphify: 'completa' },
    skillsResto: 'solo-nombre',
  },
];

export const PLANTILLA_POR_DEFECTO: PlantillaPerfilId = 'completo';

export function plantillaPorId(id: string): PlantillaPerfil | undefined {
  return PLANTILLAS_PERFIL.find((p) => p.id === id);
}

/** Lo que hay instalado en este PC (solo nombres), para elegir un perfil personalizado. */
export interface InventarioCarga {
  /** Plugins de Claude Code: nombre e id completo, y si están activos en tu configuración. */
  plugins: { nombre: string; id: string; activo: boolean }[];
  /** Skills personales de Claude Code (~/.claude/skills). */
  skills: string[];
  mcp: { claude: string[]; codex: string[]; opencode: string[] };
}

/** Disponibilidad de un proveedor en este PC (la calcula el servidor). */
export interface ProviderAvailability {
  id: ProviderId;
  disponible: boolean;
  /** Mensaje útil cuando no está: qué falta y cómo instalarlo. */
  mensaje?: string;
}

export type ModeloRol = 'opus' | 'sonnet' | 'fable' | 'haiku';

/** Un rol que se puede dar a una terminal de Claude en una carpeta. */
export interface RolTerminal {
  nombre: string;
  descripcion: string;
  suplente: boolean;
  /** Modelo que recomienda la ficha. */
  modelo: ModeloRol | null;
  /** false = arranca con la edición de archivos bloqueada. */
  escribe: boolean;
}

/** Sesión guardada en la base de datos. Nunca lleva la salida de la terminal ni secretos. */
export interface TerminalSession {
  id: string;
  /** Rol con el que arrancó (null = ninguno). */
  rol: string | null;
  nombre: string;
  proveedor: ProviderId;
  botonId: string;
  modelo: string | null;
  /** Esfuerzo elegido (null = el que tenga la CLI por defecto). */
  esfuerzo: Esfuerzo | null;
  /** Carpeta del proyecto (real, ya validada). */
  carpeta: string;
  /** Worktree git propio si otra sesión ya escribía en el mismo repo (paso 3). */
  worktree: string | null;
  /** Id de la conversación de la CLI para reanudar (Codex lo rellena después de arrancar). */
  cliSessionId: string | null;
  /** Perfil de carga de skills/plugins/MCP (paso 4). null = completo. */
  perfil: PerfilCarga | null;
  modo: TerminalMode;
  /** Tarea del dashboard vinculada (paso 7). */
  taskId: string | null;
  estado: TerminalStatus;
  cols: number;
  rows: number;
  exitCode: number | null;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

/** Eventos que el servidor manda al cliente por SSE (paso 3). */
export type TerminalEvent =
  | { tipo: 'salida'; sesionId: string; seq: number; datos: string }
  | { tipo: 'estado'; sesionId: string; estado: TerminalStatus; exitCode?: number | null }
  | { tipo: 'vista'; sesionId: string; lineas: string[] }
  /** Webs locales que ha sacado la terminal (vista previa), las más recientes primero. */
  | { tipo: 'servidores'; sesionId: string; urls: string[] }
  /** Cambió la lista de tareas de la CLI (porcentaje y «solo falta el commit»). */
  | { tipo: 'progreso'; sesionId: string; progreso: ProgresoTareas | null; soloFaltaCommit: boolean }
  | { tipo: 'creada'; sesion: TerminalSession }
  | { tipo: 'actualizada'; sesion: TerminalSession }
  | { tipo: 'cerrada'; sesionId: string };

/** Lo que ve la lista de terminales: la sesión, su mini vista (3-4 líneas) y si el proceso sigue vivo. */
export interface TerminalResumen extends TerminalSession {
  vista: string[];
  /** Webs locales detectadas en su pantalla (http://localhost:N…), para la vista previa. */
  servidores: string[];
  viva: boolean;
  /** Aviso para Dani (p. ej. no se pudo crear el worktree). */
  aviso: string | null;
  /** Lista de tareas de la CLI (solo Claude Code), leída de su transcripción sin gastar tokens. null = sin lista. */
  progreso: ProgresoTareas | null;
  /**
   * true cuando todas las tareas están completadas salvo una que trata del commit, o todas completadas sin
   * commit hecho (lo usa el aviso de Telegram). Igual que `progreso.soloFaltaCommit`, false sin lista.
   */
  soloFaltaCommit: boolean;
}

/** Avance de la lista de tareas (TodoWrite) de una terminal. */
export interface ProgresoTareas {
  total: number;
  completadas: number;
  /** Completadas entre el total, redondeado (0-100). */
  porcentaje: number;
  /** La tarea en curso (o la primera pendiente). */
  actual: string | null;
  soloFaltaCommit: boolean;
}

/** Una ventana del plan de Claude (5 h o 7 días) para la barra de tokens. */
export interface VentanaPlan {
  /** Porcentaje usado (0-100); null si la ventana ya se reinició y no se sabe el actual. */
  porcentaje: number | null;
  /** Cuándo se reinicia (ISO). */
  reinicio: string | null;
}

/** Lo que devuelve GET /api/terminales/tokens: solo porcentajes y horas de reinicio. */
export interface UsoPlan {
  /** Cuándo se midió (ISO). */
  actualizado: string | null;
  cincoHoras: VentanaPlan | null;
  sieteDias: VentanaPlan | null;
}

export interface TerminalesEstado {
  sesiones: TerminalResumen[];
}

/** Petición para crear una terminal (el cliente nunca manda ejecutables ni argumentos). */
export interface NuevaTerminal {
  botonId: string;
  carpeta: string;
  /** Sin poner = el de la CLI. Solo Claude y Codex. */
  esfuerzo?: Esfuerzo | null;
  nombre?: string;
  /** Dani ha visto los archivos que parecen secretos y acepta arrancar igualmente. */
  aceptarAvisos?: boolean;
  modo?: TerminalMode;
  /** Id de una plantilla o un perfil personalizado (por defecto, «completo»). */
  perfil?: PlantillaPerfilId | PerfilCarga;
  taskId?: string | null;
  /** Ficha de `.claude/agents` de la carpeta (solo Claude). */
  rol?: string | null;
  cols?: number;
  rows?: number;
}

// El equipo de terminales (TeamRun, TeamMember, mensajes) está en @shared/equipo (paso 8).
