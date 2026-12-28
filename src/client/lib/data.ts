// Acceso a datos con TanStack Query: cache, invalidacion y estados de carga.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type * as T from '@shared/types';
import { CLASSIC_ID, type HomeLayout, type LayoutItem } from '@shared/logic/layouts';
import { api, ApiError, qs } from './api';
import { useToast } from '../components/Toast';

export interface ResourceMap {
  foods: T.Food;
  meals: T.MealEntry;
  nutritionGoals: T.NutritionGoal;
  notes: T.Note;
  bodyWeights: T.BodyWeight;
  exercises: T.Exercise;
  routines: T.Routine;
  sessions: T.WorkoutSession;
  sets: T.SetLog;
  sleep: T.SleepLog;
  projects: T.Project;
  tasks: T.Task;
  events: T.CalendarEvent;
  timeEntries: T.TimeEntry;
  accounts: T.Account;
  transactions: T.Transaction;
  scheduled: T.ScheduledOperation;
  news: T.NewsItem;
  posts: T.SocialPost;
  videos: T.Video;
  briefings: T.NewsBriefing;
  emails: T.Email;
  drafts: T.EmailDraft;
}
export type Resource = keyof ResourceMap;

type Params = Record<string, string | number | boolean | null | undefined>;

export function useList<R extends Resource>(resource: R, params: Params = {}, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [resource, params],
    queryFn: () => api.get<ResourceMap[R][]>(`/${resource}${qs(params)}`),
    enabled: opts.enabled ?? true,
  });
}

/** Recursos cuyos cambios afectan a otros calculos (p. ej. borrar una cuenta borra sus movimientos). */
const DEPENDENTS: Partial<Record<Resource, Resource[]>> = {
  accounts: ['transactions', 'scheduled'],
  sessions: ['sets'],
  foods: ['meals'],
  projects: ['tasks', 'timeEntries', 'notes'],
  tasks: ['timeEntries'],
  emails: ['drafts'],
};

/** Recursos que marcan solas las daily tasks (gimnasio, tiempos, nutrición, sueño). */
const DAILY_SOURCES = new Set(['sessions', 'timeEntries', 'meals', 'foods', 'sleep']);

export function useInvalidate() {
  const qc = useQueryClient();
  return (...resources: string[]) => {
    for (const r of resources) {
      void qc.invalidateQueries({ queryKey: [r] });
      for (const d of DEPENDENTS[r as Resource] ?? []) void qc.invalidateQueries({ queryKey: [d] });
      if (DAILY_SOURCES.has(r)) void qc.invalidateQueries({ queryKey: ['daily'] });
    }
    void qc.invalidateQueries({ queryKey: ['meta'] });
  };
}

export function useResourceMutations<R extends Resource>(resource: R) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const onError = (e: Error) => toast.show(e.message, 'error');
  const create = useMutation({
    mutationFn: (data: Record<string, unknown>) => api.post<ResourceMap[R]>(`/${resource}`, data),
    onSuccess: () => invalidate(resource),
  });
  const update = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => api.patch<ResourceMap[R]>(`/${resource}/${id}`, data),
    onSuccess: () => invalidate(resource),
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/${resource}/${id}`),
    onSuccess: () => invalidate(resource),
    onError,
  });
  return { create, update, remove };
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => api.get<T.Settings>('/settings'), staleTime: Infinity });
}

export function useGymCycle() {
  return useQuery({ queryKey: ['gymCycle'], queryFn: () => api.get<T.GymCycle | null>('/gym/cycle') });
}

export function useSaveGymCycle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (cycle: T.GymCycle) => api.put<T.GymCycle>('/gym/cycle', cycle),
    onSuccess: (data) => qc.setQueryData(['gymCycle'], data),
  });
}

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api.get<T.AppMeta>('/meta') });
}

/** Texto con la ultima sincronizacion de una integracion (o null si nunca se ha sincronizado). */
export function useLastSync(id: string): { lastSync: string | null; isLoading: boolean } {
  const q = useIntegrations();
  return { lastSync: q.data?.find((i) => i.id === id)?.lastSync ?? null, isLoading: q.isLoading };
}

export function useIntegrations() {
  return useQuery({ queryKey: ['integrations'], queryFn: () => api.get<T.IntegrationInfo[]>('/integrations') });
}

// ---------- Diseños del Inicio (docs/INICIO-PERSONALIZABLE.md) ----------

export interface LayoutsState {
  activeId: string;
  layouts: HomeLayout[];
}

const LAYOUTS_KEY = ['layouts'] as const;

export function useLayouts() {
  return useQuery({ queryKey: LAYOUTS_KEY, queryFn: () => api.get<LayoutsState>('/layouts') });
}

/** Mutaciones de los diseños; todas invalidan ['layouts'] y avisan de los errores con un toast. */
export function useLayoutMutations() {
  const qc = useQueryClient();
  const toast = useToast();
  const onSuccess = () => void qc.invalidateQueries({ queryKey: LAYOUTS_KEY });
  // Los 400 traen el detalle por campo: se añade el primero al mensaje para que se entienda.
  const onError = (e: Error) => {
    const detail = e instanceof ApiError ? Object.values(e.fields)[0] : undefined;
    toast.show(detail ? `${e.message}: ${detail}` : e.message, 'error');
  };
  const create = useMutation({
    mutationFn: (data: { name: string; template?: 1 | 2 | 3 | 4; items?: LayoutItem[] }) => api.post<HomeLayout>('/layouts', data),
    onSuccess,
    onError,
  });
  const update = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { name?: string; items?: LayoutItem[] } }) => api.patch<HomeLayout>(`/layouts/${encodeURIComponent(id)}`, data),
    // Se pone ya en la caché lo guardado para que, al salir del editor, no se vea un instante el diseño anterior.
    onSuccess: (saved) => {
      qc.setQueryData<LayoutsState>(LAYOUTS_KEY, (cur) => (cur ? { ...cur, layouts: cur.layouts.map((l) => (l.id === saved.id ? saved : l)) } : cur));
      onSuccess();
    },
    onError,
  });
  const duplicate = useMutation({
    mutationFn: ({ id, name }: { id: string; name?: string }) => api.post<HomeLayout>(`/layouts/${encodeURIComponent(id)}/duplicate`, name ? { name } : {}),
    onSuccess,
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/layouts/${encodeURIComponent(id)}`),
    onSuccess,
    onError,
  });
  const activate = useMutation({
    mutationFn: (id: string) => api.put<{ activeId: string }>('/layouts/active', { id }),
    onSuccess,
    onError,
  });
  const resetClassic = useMutation({
    mutationFn: () => api.post<HomeLayout>(`/layouts/${CLASSIC_ID}/reset`),
    onSuccess,
    onError,
  });
  return { create, update, duplicate, remove, activate, resetClassic };
}
