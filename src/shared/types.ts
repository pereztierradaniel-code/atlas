// Modelo de dominio compartido entre servidor y cliente.
// Todas las entidades de datos del usuario llevan `isDemo` para poder
// distinguir, filtrar y borrar los datos de demostracion sin tocar los reales.

import type { DateStr } from './time';

export type Id = string;
export type Priority = 'alta' | 'media' | 'baja';

/** Origen de un dato: introducido a mano, importado, sincronizado o demostracion. */
export type DataOrigin = 'manual' | 'import' | 'synced' | 'device' | 'demo' | 'estimate' | 'duracion';

interface Base {
  id: Id;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  userName: string;
  currency: string;
  locale: string;
  /** null = no configurada por el usuario; se usa la del navegador/sistema y se indica. */
  timeZone: string | null;
  /** Ubicacion libre opcional (no se infiere). */
  location: string | null;
  activeProjectId: Id | null;
}

// ---------- Nutricion ----------

export type FoodBasis = 'g' | 'ml';
export type MealUnit = 'g' | 'ml' | 'unidad';
export type MealSlot = 'desayuno' | 'comida' | 'cena' | 'snack';

export interface Food extends Base {
  name: string;
  basis: FoodBasis; // valores nutricionales por 100 g o 100 ml
  kcalPer100: number;
  proteinPer100: number;
  carbsPer100: number;
  fatPer100: number;
  /** Gramos o ml de una unidad/racion, si aplica (p. ej. 1 huevo = 60 g). */
  unitSize: number | null;
  unitName: string | null;
  favorite: boolean;
  source: DataOrigin;
}

export interface MealEntry extends Base {
  date: DateStr;
  slot: MealSlot;
  foodId: Id;
  quantity: number;
  unit: MealUnit;
  origin: DataOrigin;
  note: string | null;
}

export interface NutritionGoal extends Base {
  /** Fecha desde la que aplica; se usa el objetivo vigente mas reciente. */
  validFrom: DateStr;
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}

export interface Macros {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

// ---------- Gimnasio ----------

export interface Exercise extends Base {
  name: string;
  muscleGroup: string | null;
}

/** Serie planificada de un ejercicio dentro de una rutina. */
export interface PlannedSet {
  reps: number;
  weight: number | null;
  /** Serie de calentamiento. */
  warmup: boolean;
  /** Etiqueta libre: «Arriba», «Brazo izq.»... */
  label: string | null;
}

export interface RoutineExercise {
  exerciseId: Id;
  sets: number;
  reps: number;
  weight: number | null;
  /** Nota del ejercicio en la rutina («peso por lado»...). */
  note?: string | null;
  /** Detalle serie a serie; si existe, manda sobre sets/reps/weight. */
  plan?: PlannedSet[];
}

/**
 * Ciclo rotativo: las rutinas se suceden en orden en cada dia de entreno,
 * sin atarse a un dia de la semana. anchorDate es un dia de entreno en el que toca routineIds[0].
 */
export interface GymCycle {
  routineIds: Id[];
  trainingWeekdays: number[];
  anchorDate: DateStr;
}

export interface Routine extends Base {
  name: string;
  /** Dias ISO (1 = lunes ... 7 = domingo) en los que esta programada. */
  weekdays: number[];
  exercises: RoutineExercise[];
}

export type SessionStatus = 'en_curso' | 'completada';

export interface WorkoutSession extends Base {
  routineId: Id | null;
  title: string;
  date: DateStr;
  status: SessionStatus;
  notes: string | null;
}

export interface SetLog extends Base {
  sessionId: Id;
  exerciseId: Id;
  setNumber: number;
  reps: number;
  weight: number;
  completed: boolean;
}

// ---------- Bloc de notas ----------

export interface Note extends Base {
  title: string;
  body: string;
  /** Proyecto al que pertenece; null = nota suelta. */
  projectId: Id | null;
}

// ---------- Peso corporal ----------

export interface BodyWeight extends Base {
  /** Un registro por dia. */
  date: DateStr;
  kg: number;
  note: string | null;
}

// ---------- Sueno ----------

export interface SleepLog extends Base {
  /** Fecha del dia en que termina el sueno (la manana). */
  date: DateStr;
  bedTime: string; // ISO
  wakeTime: string; // ISO
  /** 0-100, introducida por el usuario o aportada por un dispositivo. */
  quality: number | null;
  origin: DataOrigin;
  note: string | null;
}

// ---------- Organizacion ----------

export type TaskStatus = 'pendiente' | 'en_progreso' | 'completada' | 'cancelada';

export interface Task extends Base {
  title: string;
  notes: string | null;
  dueDate: DateStr | null;
  dueTime: string | null; // HH:MM
  priority: Priority;
  status: TaskStatus;
  projectId: Id | null;
  /** Peso relativo para el calculo del progreso del proyecto. */
  weight: number;
  completedAt: string | null;
}

export interface CalendarEvent extends Base {
  title: string;
  description: string | null;
  location: string | null;
  start: string; // ISO
  end: string; // ISO
  allDay: boolean;
  /** 'internal' o el id de la integracion de la que procede. */
  source: string;
  /** Identificador externo para evitar duplicados al sincronizar. */
  externalId: string | null;
  /** Enlace al evento original (Google Calendar). */
  url: string | null;
}

export interface Project extends Base {
  name: string;
  description: string | null;
  color: string;
  archived: boolean;
}

export type TimeCategory = 'trabajo' | 'ocio' | 'otro';
export type Device = 'ordenador' | 'movil';

export interface TimeEntry extends Base {
  start: string; // ISO
  /** null = cronometro en marcha. */
  end: string | null;
  category: TimeCategory;
  projectId: Id | null;
  taskId: Id | null;
  device: Device | null;
  app: string | null;
  origin: DataOrigin;
  note: string | null;
}

// ---------- Finanzas ----------

export type AccountType = 'corriente' | 'ahorro' | 'tarjeta' | 'inversion' | 'efectivo';

export interface Account extends Base {
  name: string;
  institution: string | null;
  type: AccountType;
  currency: string;
  balance: number;
  balanceDate: string; // ISO
  /** synced = sincronizado por proveedor, manual = introducido por el usuario, demo = ejemplo. */
  balanceOrigin: 'synced' | 'manual' | 'demo';
  includeInTotal: boolean;
  /**
   * Si esta cuenta representa el mismo dinero que otra (p. ej. una tarjeta de
   * debito ligada a la cuenta corriente), se indica aqui y no se suma dos veces.
   */
  mirrorOfAccountId: Id | null;
}

export type TxType = 'ingreso' | 'gasto' | 'transferencia';
export type TxStatus = 'confirmada' | 'pendiente';

export interface Transaction extends Base {
  accountId: Id;
  date: DateStr;
  amount: number; // positivo = entrada, negativo = salida
  description: string;
  category: string;
  type: TxType;
  status: TxStatus;
  /** Une las dos patas de una transferencia interna. */
  transferGroupId: string | null;
  origin: DataOrigin;
  externalId: string | null;
}

export interface ScheduledOperation extends Base {
  accountId: Id | null;
  date: DateStr;
  amount: number;
  description: string;
  category: string;
  /** 'forecast' = prevision explicita del usuario; otro valor = fuente real. */
  source: string;
}

// ---------- Actualidad y correo ----------

export interface NewsItem extends Base {
  sourceName: string;
  title: string;
  url: string | null;
  publishedAt: string | null;
  summary: string | null;
  relevance: number; // 0-100
  relevanceReasons: string[];
  feed: string; // 'demo' | url del feed
  /** Texto de la noticia leido de su pagina (lo usa la IA); null si no se ha leido. */
  content: string | null;
  /** ok = texto leido, pdf = el original es un PDF, error = no se pudo leer; null = sin intentar. */
  contentStatus: 'ok' | 'pdf' | 'error' | null;
}

export interface SocialPost extends Base {
  platform: 'x';
  author: string;
  handle: string;
  text: string;
  url: string | null;
  publishedAt: string;
}

export interface Video extends Base {
  title: string;
  channel: string;
  url: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  /** true solo si alguien ha comprobado que el video resume la actualidad del dia. */
  verifiedSummary: boolean;
  /** Duracion en segundos (API de YouTube); null si no se conoce. */
  durationSec: number | null;
  /** live = en directo ahora, upcoming = programado, none = video normal; null si no se conoce. */
  liveStatus: 'live' | 'upcoming' | 'none' | null;
}

export interface NewsBriefing extends Base {
  date: DateStr;
  facts: string[];
  interpretations: string[];
  consequences: string[];
  generatedBy: 'demo' | 'ai' | 'extract';
}

export interface Email extends Base {
  fromName: string;
  fromAddress: string;
  subject: string;
  snippet: string;
  summary: string | null;
  receivedAt: string;
  priority: Priority;
  needsReply: boolean;
  starred: boolean;
  archived: boolean;
  read: boolean;
  source: string; // 'demo' | 'gmail'
  externalId: string | null;
  /** Enlace al hilo original en Gmail. */
  url: string | null;
}

export interface EmailDraft extends Base {
  emailId: Id;
  body: string;
  generatedBy: 'demo' | 'ai' | 'usuario';
}

// ---------- Integraciones ----------

export type IntegrationStatus = 'no_configurada' | 'configurada' | 'conectada' | 'error' | 'no_implementada';

export interface IntegrationInfo {
  id: string;
  name: string;
  category: string;
  status: IntegrationStatus;
  /** Que funciona de verdad hoy con esta integracion. */
  works: string;
  pending: string;
  envVars: string[];
  lastSync: string | null;
  lastError: string | null;
}

export interface SyncRun {
  id: Id;
  integrationId: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'ok' | 'error';
  itemsAdded: number;
  message: string | null;
}

export interface AppMeta {
  demoCounts: Record<string, number>;
  realCounts: Record<string, number>;
  aiEnabled: boolean;
  aiProvider: string;
  serverTimeZone: string;
  version: string;
}
