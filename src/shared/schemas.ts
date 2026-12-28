// Esquemas de validacion (zod) de los datos que entran por la API.
// El servidor valida siempre; el cliente los reutiliza para validar formularios.

import { z } from 'zod';
import { addDays, isoWeekday } from './time';
import { CLASSIC_ID, CLASSIC_ITEMS, CLASSIC_NAME, GRID_COLUMNS, MAX_ITEMS, MAX_LAYOUTS, WIDGET_TYPES, findOverlap, type HomeLayout, type LayoutItem } from './logic/layouts';

// Los mensajes de validación salen en español (el de «texto obligatorio», en cristiano).
z.config({
  ...z.locales.es(),
  customError: (i) => (i.code === 'too_small' && i.origin === 'string' && i.minimum === 1 ? 'Obligatorio' : undefined),
});

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha con formato AAAA-MM-DD');
const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora con formato HH:MM');
const iso = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Fecha y hora no válidas');
const text = (max: number) => z.string().trim().min(1, 'Obligatorio').max(max);
const optText = (max: number) => z.string().trim().max(max).nullable().default(null);
const priority = z.enum(['alta', 'media', 'baja']);
const nonNeg = z.number().finite().min(0);

export const settingsSchema = z.object({
  userName: text(60),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Código ISO de 3 letras'),
  locale: z.string().min(2).max(20),
  timeZone: z
    .string()
    .max(60)
    .nullable()
    .refine((tz) => {
      if (tz === null) return true;
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Zona horaria no válida'),
  location: optText(80),
  activeProjectId: z.string().nullable().default(null),
});

export const foodSchema = z.object({
  name: text(80),
  basis: z.enum(['g', 'ml']),
  kcalPer100: nonNeg.max(900),
  proteinPer100: nonNeg.max(100),
  carbsPer100: nonNeg.max(100),
  fatPer100: nonNeg.max(100),
  unitSize: z.number().positive().max(5000).nullable().default(null),
  unitName: optText(30),
  favorite: z.boolean().default(false),
  source: z.enum(['manual', 'import', 'estimate']).default('manual'),
});

export const mealEntrySchema = z
  .object({
    date: dateStr,
    slot: z.enum(['desayuno', 'comida', 'cena', 'snack']),
    foodId: z.string().min(1),
    quantity: z.number().positive().max(10000),
    unit: z.enum(['g', 'ml', 'unidad']),
    origin: z.enum(['manual', 'estimate']).default('manual'),
    note: optText(200),
  });

export const nutritionGoalSchema = z.object({
  validFrom: dateStr,
  kcal: z.number().positive().max(10000).nullable(),
  protein: z.number().positive().max(1000).nullable(),
  carbs: z.number().positive().max(2000).nullable(),
  fat: z.number().positive().max(1000).nullable(),
});

export const exerciseSchema = z.object({
  name: text(80),
  muscleGroup: optText(40),
});

export const routineSchema = z.object({
  name: text(80),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7),
  exercises: z
    .array(
      z.object({
        exerciseId: z.string().min(1),
        sets: z.number().int().min(1).max(20),
        reps: z.number().int().min(1).max(100),
        weight: z.number().min(0).max(1000).nullable(),
        note: z.string().trim().max(120).nullable().optional(),
        plan: z
          .array(
            z.object({
              reps: z.number().int().min(1).max(100),
              weight: z.number().min(0).max(1000).nullable(),
              warmup: z.boolean().default(false),
              label: z.string().trim().max(40).nullable().default(null),
            }),
          )
          .min(1)
          .max(20)
          .optional(),
      }),
    )
    .max(30),
});

export const gymCycleSchema = z.object({
  routineIds: z.array(z.string().min(1)).max(14),
  trainingWeekdays: z.array(z.number().int().min(1).max(7)).max(7),
  anchorDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida')
    .refine((d) => addDays(d, 0) === d, 'Fecha no válida'),
}).refine((c) => c.trainingWeekdays.includes(isoWeekday(c.anchorDate)), { message: 'El día de referencia tiene que ser un día de entreno', path: ['anchorDate'] });

export const sessionSchema = z.object({
  routineId: z.string().nullable(),
  title: text(80),
  date: dateStr,
  status: z.enum(['en_curso', 'completada']).default('en_curso'),
  notes: optText(500),
});

export const setLogSchema = z.object({
  sessionId: z.string().min(1),
  exerciseId: z.string().min(1),
  setNumber: z.number().int().min(1).max(50),
  reps: z.number().int().min(0).max(200),
  weight: z.number().min(0).max(1000),
  completed: z.boolean().default(false),
});

export const noteSchema = z.object({
  title: z.string().trim().min(1, 'La nota necesita un título').max(120, 'Máximo 120 caracteres'),
  body: z.string().max(20000, 'Máximo 20.000 caracteres').default(''),
  projectId: z.string().min(1).nullable().default(null),
});

export const bodyWeightSchema = z.object({
  date: dateStr,
  kg: z.number().min(20, 'El peso debe estar entre 20 y 400 kg').max(400, 'El peso debe estar entre 20 y 400 kg'),
  note: optText(200),
});

export const sleepLogSchema = z
  .object({
    date: dateStr,
    bedTime: iso,
    wakeTime: iso,
    quality: z.number().int().min(0).max(100).nullable(),
    origin: z.enum(['manual', 'device', 'import']).default('manual'),
    note: optText(300),
  })
  .refine((v) => Date.parse(v.wakeTime) > Date.parse(v.bedTime), {
    message: 'La hora de despertar debe ser posterior a la de acostarse',
    path: ['wakeTime'],
  })
  .refine((v) => Date.parse(v.wakeTime) - Date.parse(v.bedTime) <= 24 * 3600_000, {
    message: 'Un registro de sueño no puede superar 24 horas',
    path: ['wakeTime'],
  });

export const taskSchema = z.object({
  title: text(140),
  notes: optText(2000),
  dueDate: dateStr.nullable().default(null),
  dueTime: timeStr.nullable().default(null),
  priority: priority.default('media'),
  status: z.enum(['pendiente', 'en_progreso', 'completada', 'cancelada']).default('pendiente'),
  projectId: z.string().nullable().default(null),
  weight: z.number().positive().max(100).default(1),
});

export const eventSchema = z
  .object({
    title: text(140),
    description: optText(2000),
    location: optText(200),
    start: iso,
    end: iso,
    allDay: z.boolean().default(false),
  })
  .refine((v) => Date.parse(v.end) >= Date.parse(v.start), {
    message: 'El fin debe ser posterior al inicio',
    path: ['end'],
  });

export const projectSchema = z.object({
  name: text(80),
  description: optText(1000),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#A18BFF'),
  archived: z.boolean().default(false),
});

export const timeEntrySchema = z
  .object({
    start: iso,
    end: iso.nullable(),
    category: z.enum(['trabajo', 'ocio', 'otro']),
    projectId: z.string().nullable().default(null),
    taskId: z.string().nullable().default(null),
    device: z.enum(['ordenador', 'movil']).nullable().default(null),
    app: optText(60),
    origin: z.enum(['manual', 'import', 'device']).default('manual'),
    note: optText(300),
  })
  .refine((v) => v.end === null || Date.parse(v.end) > Date.parse(v.start), {
    message: 'El fin debe ser posterior al inicio',
    path: ['end'],
  });

export const accountSchema = z.object({
  name: text(80),
  institution: optText(80),
  type: z.enum(['corriente', 'ahorro', 'tarjeta', 'inversion', 'efectivo']),
  currency: z.string().regex(/^[A-Z]{3}$/),
  balance: z.number().finite(),
  balanceDate: iso,
  balanceOrigin: z.enum(['manual']).default('manual'),
  includeInTotal: z.boolean().default(true),
  mirrorOfAccountId: z.string().nullable().default(null),
});

export const transactionSchema = z
  .object({
    accountId: z.string().min(1),
    date: dateStr,
    amount: z.number().finite().refine((n) => n !== 0, 'El importe no puede ser 0'),
    description: text(200),
    category: text(40),
    type: z.enum(['ingreso', 'gasto', 'transferencia']),
    status: z.enum(['confirmada', 'pendiente']).default('confirmada'),
    transferGroupId: z.string().max(64).nullable().default(null),
    origin: z.enum(['manual', 'import']).default('manual'),
    externalId: z.string().max(128).nullable().default(null),
  })
  .refine((v) => v.type !== 'ingreso' || v.amount > 0, { message: 'Un ingreso debe ser positivo', path: ['amount'] })
  .refine((v) => v.type !== 'gasto' || v.amount < 0, { message: 'Un gasto debe ser negativo', path: ['amount'] });

export const scheduledOperationSchema = z.object({
  accountId: z.string().nullable().default(null),
  date: dateStr,
  amount: z.number().finite(),
  description: text(200),
  category: text(40),
  source: z.literal('forecast').default('forecast'),
});

export const emailPatchSchema = z
  .object({
    starred: z.boolean(),
    archived: z.boolean(),
    read: z.boolean(),
    needsReply: z.boolean(),
  })
  .partial();

export const draftSchema = z.object({ body: z.string().max(10000) });

export const csvImportSchema = z.object({
  accountId: z.string().min(1),
  csv: z.string().min(1).max(2_000_000),
  mapping: z.object({
    date: z.number().int().min(0),
    description: z.number().int().min(0),
    amount: z.number().int().min(0),
    category: z.number().int().min(0).nullable(),
  }),
  hasHeader: z.boolean(),
  dateFormat: z.enum(['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY']),
});

export const bbvaImportSchema = z.object({
  accountId: z.string().min(1),
  /** Excel de BBVA («Últimos movimientos») en base64. */
  file: z.string().min(1).max(8_000_000).regex(/^[A-Za-z0-9+/=]+$/, 'El archivo no está en base64'),
  /** Claves de movimientos del extracto que NO son el mismo que uno apuntado desde el iPhone. */
  noEmparejar: z.array(z.string().max(300)).max(1000).default([]),
});

export const usageImportSchema = z.object({
  csv: z.string().min(1).max(2_000_000),
});

export const chatSchema = z.object({
  date: dateStr,
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
    .min(1)
    .max(30),
});

export const photoSchema = z.object({
  /** data URL base64 de una imagen JPEG/PNG/WebP. */
  image: z
    .string()
    .max(8_000_000)
    .regex(/^data:image\/(jpeg|png|webp);base64,/, 'Formato de imagen no admitido'),
});

// ---------- Diseños del Inicio (docs/INICIO-PERSONALIZABLE.md) ----------
const gridInt = (min: number, max: number) => z.number().int('Debe ser un número entero').min(min).max(max);

export const layoutItemSchema = z
  .object({
    id: text(80),
    type: z.enum(WIDGET_TYPES),
    x: gridInt(0, GRID_COLUMNS - 1),
    y: gridInt(0, 10000),
    w: gridInt(1, GRID_COLUMNS),
    h: gridInt(1, 12),
    config: z
      .record(z.string().max(40, 'Clave de configuración demasiado larga'), z.union([z.string().max(200), z.number(), z.boolean(), z.null()]))
      .refine((c) => Object.keys(c).length <= 10, { message: 'Como mucho 10 opciones de configuración' })
      .default({}),
  })
  .refine((i) => i.x + i.w <= GRID_COLUMNS, { message: 'La ventana se sale de las 12 columnas', path: ['w'] });

export const layoutItemsSchema = z
  .array(layoutItemSchema)
  .max(MAX_ITEMS, `Como mucho ${MAX_ITEMS} ventanas`)
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    items.forEach((i, k) => {
      if (seen.has(i.id)) ctx.addIssue({ code: 'custom', message: 'Id de ventana repetido', path: [k, 'id'] });
      seen.add(i.id);
    });
    const clash = findOverlap(items);
    if (clash) ctx.addIssue({ code: 'custom', message: `Las ventanas ${clash[0]} y ${clash[1]} se solapan`, path: [] });
  });

const layoutName = text(60);

export const layoutCreateSchema = z.object({
  name: layoutName,
  template: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  items: layoutItemsSchema.optional(),
});
export const layoutPatchSchema = z.object({ name: layoutName.optional(), items: layoutItemsSchema.optional() });
export const layoutDuplicateSchema = z.object({ name: layoutName.optional() });
export const layoutActiveSchema = z.object({ id: z.string().min(1) });

/**
 * Lee el almacén de diseños guardado (kv 'homeLayouts') sin fiarse de él: datos corruptos o de una
 * versión anterior no deben tumbar las rutas. Valida por partes y descarta lo que no sirve: diseños sin
 * id/nombre válidos o repetidos, ventanas no válidas (tipo desconocido, fuera de rango), con id repetido
 * o que pisan a una anterior. Garantiza «Clásico» y que activeId apunte a un diseño existente.
 */
export function sanitizeLayoutStore(raw: unknown): { activeId: string; layouts: HomeLayout[] } {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawLayouts = Array.isArray(obj.layouts) ? obj.layouts : [];
  const head = z.object({ id: z.string().min(1).max(80), name: layoutName, items: z.array(z.unknown()).catch([]) });
  const layouts: HomeLayout[] = [];
  for (const entry of rawLayouts) {
    const h = head.safeParse(entry);
    if (!h.success || layouts.some((l) => l.id === h.data.id)) continue;
    const items: LayoutItem[] = [];
    for (const candidate of h.data.items) {
      if (items.length >= MAX_ITEMS) break;
      const r = layoutItemSchema.safeParse(candidate);
      if (!r.success) continue;
      const item = r.data as LayoutItem;
      if (items.some((x) => x.id === item.id) || findOverlap([...items, item])) continue;
      items.push(item);
    }
    layouts.push({ id: h.data.id, name: h.data.name, items });
  }
  if (!layouts.some((l) => l.id === CLASSIC_ID)) layouts.unshift({ id: CLASSIC_ID, name: CLASSIC_NAME, items: structuredClone(CLASSIC_ITEMS) });
  const kept = layouts.slice(0, MAX_LAYOUTS);
  if (!kept.some((l) => l.id === CLASSIC_ID)) kept[kept.length - 1] = layouts.find((l) => l.id === CLASSIC_ID)!;
  const activeId = typeof obj.activeId === 'string' && kept.some((l) => l.id === obj.activeId) ? obj.activeId : CLASSIC_ID;
  return { activeId, layouts: kept };
}

export type SettingsInput = z.infer<typeof settingsSchema>;
export type TaskInput = z.infer<typeof taskSchema>;
export type EventInput = z.infer<typeof eventSchema>;
export type MealEntryInput = z.infer<typeof mealEntrySchema>;
export type FoodInput = z.infer<typeof foodSchema>;
export type TransactionInput = z.infer<typeof transactionSchema>;
export type TimeEntryInput = z.infer<typeof timeEntrySchema>;
export type NoteInput = z.infer<typeof noteSchema>;
export type BodyWeightInput = z.infer<typeof bodyWeightSchema>;
export type SleepLogInput = z.infer<typeof sleepLogSchema>;
export type CsvImportInput = z.infer<typeof csvImportSchema>;
