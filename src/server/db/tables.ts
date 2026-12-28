import type * as T from '@shared/types';
import type { DB } from './db';
import { Repo, type TableSpec } from './repo';

const spec = (table: string, orderBy: string, columns: TableSpec['columns']): TableSpec => ({ table, orderBy, columns });

export const SPECS = {
  foods: spec('foods', 'name COLLATE NOCASE', {
    name: 'text', basis: 'text', kcalPer100: 'num', proteinPer100: 'num', carbsPer100: 'num', fatPer100: 'num',
    unitSize: 'num', unitName: 'text', favorite: 'bool', source: 'text',
  }),
  meals: spec('meal_entries', 'date DESC, created_at', {
    date: 'text', slot: 'text', foodId: 'text', quantity: 'num', unit: 'text', origin: 'text', note: 'text',
  }),
  nutritionGoals: spec('nutrition_goals', 'valid_from DESC', {
    validFrom: 'text', kcal: 'num', protein: 'num', carbs: 'num', fat: 'num',
  }),
  notes: spec('notes', 'updated_at DESC', { title: 'text', body: 'text', projectId: 'text' }),
  bodyWeights: spec('body_weights', 'date DESC', { date: 'text', kg: 'num', note: 'text' }),
  exercises: spec('exercises', 'name COLLATE NOCASE', { name: 'text', muscleGroup: 'text' }),
  routines: spec('routines', 'name COLLATE NOCASE', { name: 'text', weekdays: 'json', exercises: 'json' }),
  sessions: spec('workout_sessions', 'date DESC, created_at DESC', {
    routineId: 'text', title: 'text', date: 'text', status: 'text', notes: 'text',
  }),
  sets: spec('set_logs', 'set_number', {
    sessionId: 'text', exerciseId: 'text', setNumber: 'num', reps: 'num', weight: 'num', completed: 'bool',
  }),
  sleep: spec('sleep_logs', 'date DESC', {
    date: 'text', bedTime: 'text', wakeTime: 'text', quality: 'num', origin: 'text', note: 'text',
  }),
  projects: spec('projects', 'archived, name COLLATE NOCASE', {
    name: 'text', description: 'text', color: 'text', archived: 'bool',
  }),
  tasks: spec('tasks', 'due_date IS NULL, due_date, due_time, created_at', {
    title: 'text', notes: 'text', dueDate: 'text', dueTime: 'text', priority: 'text', status: 'text',
    projectId: 'text', weight: 'num', completedAt: 'text',
  }),
  events: spec('events', 'start', {
    title: 'text', description: 'text', location: 'text', start: 'text', end: 'text', allDay: 'bool',
    source: 'text', externalId: 'text', url: 'text',
  }),
  timeEntries: spec('time_entries', 'start DESC', {
    start: 'text', end: 'text', category: 'text', projectId: 'text', taskId: 'text', device: 'text', app: 'text',
    origin: 'text', note: 'text',
  }),
  accounts: spec('accounts', 'name COLLATE NOCASE', {
    name: 'text', institution: 'text', type: 'text', currency: 'text', balance: 'num', balanceDate: 'text',
    balanceOrigin: 'text', includeInTotal: 'bool', mirrorOfAccountId: 'text',
  }),
  transactions: spec('transactions', 'date DESC, created_at DESC', {
    accountId: 'text', date: 'text', amount: 'num', description: 'text', category: 'text', type: 'text',
    status: 'text', transferGroupId: 'text', origin: 'text', externalId: 'text',
  }),
  scheduled: spec('scheduled_operations', 'date', {
    accountId: 'text', date: 'text', amount: 'num', description: 'text', category: 'text', source: 'text',
  }),
  news: spec('news_items', 'relevance DESC, published_at DESC', {
    sourceName: 'text', title: 'text', url: 'text', publishedAt: 'text', summary: 'text', relevance: 'num',
    relevanceReasons: 'json', feed: 'text', content: 'text', contentStatus: 'text',
  }),
  posts: spec('social_posts', 'published_at DESC', {
    platform: 'text', author: 'text', handle: 'text', text: 'text', url: 'text', publishedAt: 'text',
  }),
  videos: spec('videos', 'published_at DESC', {
    title: 'text', channel: 'text', url: 'text', thumbnailUrl: 'text', publishedAt: 'text', verifiedSummary: 'bool',
    durationSec: 'num', liveStatus: 'text',
  }),
  briefings: spec('news_briefings', 'date DESC', {
    date: 'text', facts: 'json', interpretations: 'json', consequences: 'json', generatedBy: 'text',
  }),
  emails: spec('emails', 'received_at DESC', {
    fromName: 'text', fromAddress: 'text', subject: 'text', snippet: 'text', summary: 'text', receivedAt: 'text',
    priority: 'text', needsReply: 'bool', starred: 'bool', archived: 'bool', read: 'bool', source: 'text',
    externalId: 'text', url: 'text',
  }),
  drafts: spec('email_drafts', 'updated_at DESC', { emailId: 'text', body: 'text', generatedBy: 'text' }),
} as const;

/** Condicion SQL: tareas que no pertenecen a un proyecto archivado (las sueltas siempre cuentan). */
export const TAREAS_SIN_ARCHIVADOS = '(project_id IS NULL OR project_id NOT IN (SELECT id FROM projects WHERE archived = 1))';

export type ResourceName = keyof typeof SPECS;

export interface Repos {
  foods: Repo<T.Food>;
  meals: Repo<T.MealEntry>;
  nutritionGoals: Repo<T.NutritionGoal>;
  notes: Repo<T.Note>;
  bodyWeights: Repo<T.BodyWeight>;
  exercises: Repo<T.Exercise>;
  routines: Repo<T.Routine>;
  sessions: Repo<T.WorkoutSession>;
  sets: Repo<T.SetLog>;
  sleep: Repo<T.SleepLog>;
  projects: Repo<T.Project>;
  tasks: Repo<T.Task>;
  events: Repo<T.CalendarEvent>;
  timeEntries: Repo<T.TimeEntry>;
  accounts: Repo<T.Account>;
  transactions: Repo<T.Transaction>;
  scheduled: Repo<T.ScheduledOperation>;
  news: Repo<T.NewsItem>;
  posts: Repo<T.SocialPost>;
  videos: Repo<T.Video>;
  briefings: Repo<T.NewsBriefing>;
  emails: Repo<T.Email>;
  drafts: Repo<T.EmailDraft>;
}

export function createRepos(db: DB): Repos {
  const out = {} as Record<string, Repo<never>>;
  for (const [name, s] of Object.entries(SPECS)) out[name] = new Repo(db, s);
  return out as unknown as Repos;
}

/**
 * Orden de borrado de los datos de demostracion: primero los hijos.
 * Las claves foraneas en cascada cubren el resto.
 */
export const DEMO_DELETE_ORDER: ResourceName[] = [
  'drafts', 'emails', 'briefings', 'videos', 'posts', 'news',
  'sets', 'sessions', 'routines', 'meals', 'nutritionGoals', 'bodyWeights', 'sleep',
  'timeEntries', 'tasks', 'events', 'projects',
  'scheduled', 'transactions', 'accounts',
  'exercises', 'foods',
];
