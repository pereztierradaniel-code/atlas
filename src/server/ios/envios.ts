// Envíos del iPhone (POST /ios/enviar). El móvil guarda cada acción en una cola con un id propio
// y la reenvía hasta que el servidor responde: aquí cada id se trata UNA sola vez, en una
// transacción, y un reintento recibe el resultado guardado («duplicado»). Desde el móvil no se
// borra ni se edita nada: solo se crean registros (y se marca la casilla de un daily).

import { z } from 'zod';
import { categorizeBbva } from '@shared/logic/bbva';
import { macrosFor } from '@shared/logic/nutrition';
import { addDays, toDateStr, todayIn } from '@shared/time';
import type { AppContext } from '../context';
import { transaction } from '../db/db';
import { itemComidaSchema } from '../meal-photo';
import { marcarDaily, tareaDailyActiva } from '../routes/daily';
import type { Permiso, Permisos } from './permisos';

/** Importe máximo de un movimiento apuntado desde el iPhone (decisión de Dani, 2026-12-07). */
export const IMPORTE_MAXIMO = 3000;
const DIAS_ATRAS = 14;
const MARGEN_FUTURO_MS = 5 * 60_000;
const DIAS_REGISTRO = 90;

export class Rechazo extends Error {}

const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'id no válido')
  .transform((s) => s.toLowerCase());

const item = z
  .object({
    id: uuid,
    tipo: z.string().max(30),
    creadoEn: z.string().max(40),
    datos: z.unknown(),
  })
  .strict();

export const enviarSchema = z.object({ items: z.array(item).min(1).max(50) }).strict();
export type ItemEnvio = z.infer<typeof item>;

const texto = (max: number) => z.string().trim().min(1).max(max);

const movimientoSchema = z
  .object({
    cuenta: z.string().min(1).max(64),
    tipo: z.enum(['gasto', 'ingreso']),
    importe: z.number().finite().positive().max(IMPORTE_MAXIMO),
    concepto: texto(80),
    categoria: texto(40).optional(),
  })
  .strict();

const fechaDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const dailySchema = z.object({ taskId: z.string().min(1).max(64), fecha: fechaDia, hecho: z.boolean() }).strict();
const suenoSchema = z
  .object({ acostarse: z.string().max(40), levantarse: z.string().max(40), calidad: z.number().int().min(0).max(100).optional() })
  .strict();
const comidaSchema = z
  .object({
    franja: z.enum(['desayuno', 'comida', 'cena', 'snack']),
    items: z.array(itemComidaSchema.extend({ grams: z.number().positive().max(5000) }).strict()).min(1).max(20),
  })
  .strict();
const franja = z.enum(['desayuno', 'comida', 'cena', 'snack']);
const comidaRapidaSchema = z
  .object({ foodId: z.string().min(1).max(64), cantidad: z.number().positive().max(5000), unidad: z.enum(['g', 'ml', 'unidad']), franja })
  .strict();
const comidaNuevaSchema = z
  .object({
    nombre: texto(80),
    base: z.enum(['g', 'ml']),
    cantidad: z.number().positive().max(5000),
    kcalPer100: z.number().min(0).max(900),
    proteinPer100: z.number().min(0).max(100),
    carbsPer100: z.number().min(0).max(100),
    fatPer100: z.number().min(0).max(100),
    franja,
  })
  .strict();
const serieSchema = z
  .object({
    rutinaId: z.string().min(1).max(64),
    exerciseId: z.string().min(1).max(64),
    n: z.number().int().min(1).max(50),
    reps: z.number().int().min(0).max(200),
    peso: z.number().min(0).max(500),
  })
  .strict();
const finEntrenoSchema = z.object({ rutinaId: z.string().min(1).max(64) }).strict();

type Resultado = Record<string, unknown>;
interface Tipo {
  permiso: Permiso;
  tratar: (ctx: AppContext, it: ItemEnvio, creado: Date) => Resultado;
}

const parsear = <T>(schema: z.ZodType<T>, datos: unknown): T => {
  const r = schema.safeParse(datos);
  if (!r.success) {
    const i = r.error.issues[0]!;
    throw new Rechazo(`Datos no válidos${i.path.length ? ` (${i.path.join('.')})` : ''}: ${i.message}`);
  }
  return r.data;
};

const euros = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;

const TIPOS: Record<string, Tipo> = {
  movimiento: {
    permiso: 'movimientos',
    tratar(ctx, it, creado) {
      const d = parsear(movimientoSchema, it.datos);
      const cuenta = ctx.repos.accounts.get(d.cuenta);
      if (!cuenta || cuenta.isDemo) throw new Rechazo('La cuenta no existe');
      const importe = Math.round(d.importe * 100) / 100;
      if (importe <= 0) throw new Rechazo('El importe no puede ser 0');
      const amount = d.tipo === 'gasto' ? -importe : importe;
      const tx = ctx.repos.transactions.insert({
        isDemo: false,
        accountId: cuenta.id,
        date: toDateStr(creado, ctx.timeZone()),
        amount,
        description: `${d.concepto} (iPhone)`,
        category: d.categoria ?? categorizeBbva(d.concepto, amount).category,
        type: d.tipo,
        status: 'confirmada',
        transferGroupId: null,
        origin: 'manual',
        externalId: `ios:${it.id}`,
      });
      // El saldo cambia al momento (decisión de Dani), salvo que el saldo guardado sea posterior
      // al movimiento: entonces ya lo incluye (p. ej. se importó el extracto mientras esperaba en la cola).
      const ajustado = creado.toISOString() >= cuenta.balanceDate;
      if (ajustado) ctx.repos.accounts.update(cuenta.id, { balance: Math.round((cuenta.balance + amount) * 100) / 100 });
      return { movimientoId: tx.id, resumen: `${d.tipo === 'gasto' ? 'Gasto' : 'Ingreso'} ${euros(importe)} · ${d.concepto}`, saldoAjustado: ajustado };
    },
  },

  daily: {
    permiso: 'daily',
    tratar(ctx, it) {
      const d = parsear(dailySchema, it.datos);
      const hoy = todayIn(ctx.timeZone());
      if (d.fecha > hoy || d.fecha < addDays(hoy, -DIAS_ATRAS)) throw new Rechazo('Fecha fuera de rango');
      const t = tareaDailyActiva(ctx, d.taskId);
      if (!t) throw new Rechazo('Esa tarea diaria ya no existe');
      // Es la misma casilla que en la web: marcar o desmarcar no borra nada.
      marcarDaily(ctx, t.id, d.fecha, d.hecho);
      return { resumen: `${d.hecho ? '✓' : '○'} ${t.title}` };
    },
  },

  sueno: {
    permiso: 'sueno',
    tratar(ctx, it, creado) {
      const d = parsear(suenoSchema, it.datos);
      const ini = Date.parse(d.acostarse);
      const fin = Date.parse(d.levantarse);
      if (!Number.isFinite(ini) || !Number.isFinite(fin)) throw new Rechazo('Horas no válidas');
      const min = (fin - ini) / 60_000;
      if (min < 60 || min > 16 * 60) throw new Rechazo('El sueño tiene que durar entre 1 y 16 horas');
      if (fin > creado.getTime() + MARGEN_FUTURO_MS) throw new Rechazo('La hora de levantarse está en el futuro');
      const fecha = toDateStr(new Date(fin), ctx.timeZone());
      if (ctx.repos.sleep.list({ where: ['date = ?'], params: [fecha] }).length)
        throw new Rechazo('Ya hay sueño ese día; edítalo en el PC');
      ctx.repos.sleep.insert({ date: fecha, bedTime: new Date(ini).toISOString(), wakeTime: new Date(fin).toISOString(), quality: d.calidad ?? null, origin: 'manual', note: 'iPhone' });
      return { resumen: `Sueño ${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')}` };
    },
  },

  comida: {
    permiso: 'comida',
    tratar(ctx, it, creado) {
      const d = parsear(comidaSchema, it.datos);
      const fecha = toDateStr(creado, ctx.timeZone());
      let kcal = 0;
      for (const x of d.items) {
        const food = ctx.repos.foods.insert({
          isDemo: false,
          name: `${x.name.trim()} (estimado)`.slice(0, 80),
          basis: 'g',
          kcalPer100: x.kcalPer100,
          proteinPer100: x.proteinPer100,
          carbsPer100: x.carbsPer100,
          fatPer100: x.fatPer100,
          unitSize: null,
          unitName: null,
          favorite: false,
          source: 'estimate',
        });
        ctx.repos.meals.insert({ isDemo: false, date: fecha, slot: d.franja, foodId: food.id, quantity: x.grams, unit: 'g', origin: 'estimate', note: 'Foto desde iPhone' });
        kcal += (x.kcalPer100 * x.grams) / 100;
      }
      return { resumen: `Comida (${d.franja}) · ${Math.round(kcal)} kcal estimadas` };
    },
  },

  comida_rapida: {
    permiso: 'comida',
    tratar(ctx, it, creado) {
      const d = parsear(comidaRapidaSchema, it.datos);
      const food = ctx.repos.foods.get(d.foodId);
      if (!food || food.isDemo) throw new Rechazo('Ese alimento ya no existe');
      if (d.unidad === 'unidad' && !food.unitSize) throw new Rechazo('Ese alimento no tiene unidades; usa gramos');
      if (d.unidad !== 'unidad' && d.unidad !== food.basis) throw new Rechazo(`Ese alimento va en ${food.basis}`);
      ctx.repos.meals.insert({ isDemo: false, date: toDateStr(creado, ctx.timeZone()), slot: d.franja, foodId: food.id, quantity: d.cantidad, unit: d.unidad, origin: 'manual', note: 'iPhone' });
      const kcal = macrosFor(food, d.cantidad, d.unidad).kcal;
      return { resumen: `${food.name} · ${d.cantidad} ${d.unidad === 'unidad' ? food.unitName ?? 'ud.' : d.unidad} · ${Math.round(kcal)} kcal (${d.franja})` };
    },
  },

  comida_nueva: {
    permiso: 'comida',
    tratar(ctx, it, creado) {
      const d = parsear(comidaNuevaSchema, it.datos);
      const food = ctx.repos.foods.insert({
        isDemo: false,
        name: d.nombre,
        basis: d.base,
        kcalPer100: d.kcalPer100,
        proteinPer100: d.proteinPer100,
        carbsPer100: d.carbsPer100,
        fatPer100: d.fatPer100,
        unitSize: null,
        unitName: null,
        favorite: false,
        source: 'manual',
      });
      ctx.repos.meals.insert({ isDemo: false, date: toDateStr(creado, ctx.timeZone()), slot: d.franja, foodId: food.id, quantity: d.cantidad, unit: d.base, origin: 'manual', note: 'iPhone' });
      return { resumen: `${d.nombre} · ${d.cantidad} ${d.base} · ${Math.round((d.kcalPer100 * d.cantidad) / 100)} kcal (${d.franja})` };
    },
  },

  serie: {
    permiso: 'gimnasio',
    tratar(ctx, it, creado) {
      const d = parsear(serieSchema, it.datos);
      const rutina = ctx.repos.routines.get(d.rutinaId);
      if (!rutina || !rutina.exercises.some((e) => e.exerciseId === d.exerciseId)) throw new Rechazo('Ese ejercicio no está en la rutina');
      const fecha = toDateStr(creado, ctx.timeZone());
      let sesion = ctx.repos.sessions.list({ where: ['routine_id = ?', 'date = ?'], params: [rutina.id, fecha] })[0];
      if (!sesion) sesion = ctx.repos.sessions.insert({ isDemo: false, routineId: rutina.id, title: rutina.name, date: fecha, status: 'en_curso', notes: null });
      const previa = ctx.repos.sets.list({ where: ['session_id = ?', 'exercise_id = ?', 'set_number = ?'], params: [sesion.id, d.exerciseId, d.n] })[0];
      // Una serie ya hecha no se edita desde el móvil; una guardada sin completar sí se completa.
      if (previa?.completed) throw new Rechazo('Esa serie ya está apuntada; edítala en el PC');
      if (previa) ctx.repos.sets.update(previa.id, { reps: d.reps, weight: d.peso, completed: true });
      else ctx.repos.sets.insert({ isDemo: false, sessionId: sesion.id, exerciseId: d.exerciseId, setNumber: d.n, reps: d.reps, weight: d.peso, completed: true });
      const nombre = ctx.repos.exercises.get(d.exerciseId)?.name ?? 'Serie';
      return { resumen: `${nombre} · serie ${d.n}: ${d.reps}×${d.peso} kg`, sesionId: sesion.id };
    },
  },

  fin_entreno: {
    permiso: 'gimnasio',
    tratar(ctx, it, creado) {
      const d = parsear(finEntrenoSchema, it.datos);
      const fecha = toDateStr(creado, ctx.timeZone());
      const sesion = ctx.repos.sessions.list({ where: ['routine_id = ?', 'date = ?'], params: [d.rutinaId, fecha] })[0];
      if (!sesion) throw new Rechazo('No hay entreno de esa rutina ese día');
      if (sesion.status !== 'completada') ctx.repos.sessions.update(sesion.id, { status: 'completada' });
      return { resumen: `Entreno terminado · ${sesion.title}` };
    },
  },
};

export const TIPOS_ENVIO = Object.keys(TIPOS);

export interface ResultadoEnvio {
  id: string;
  estado: 'ok' | 'duplicado' | 'rechazado';
  error?: string;
  datos?: Resultado;
}

export function tratarEnvios(ctx: AppContext, items: ItemEnvio[], permisos: Permisos, ahora = new Date()): ResultadoEnvio[] {
  limpiar(ctx, ahora);
  const previo = ctx.db.prepare('SELECT estado, resultado_json FROM ios_envios WHERE id = ?');
  const guardar = ctx.db.prepare('INSERT INTO ios_envios (id, tipo, creado_en, recibido_en, estado, resultado_json) VALUES (?, ?, ?, ?, ?, ?)');
  const out: ResultadoEnvio[] = [];
  const vistos = new Set<string>();
  for (const it of items) {
    if (vistos.has(it.id)) {
      out.push({ id: it.id, estado: 'duplicado' });
      continue;
    }
    vistos.add(it.id);
    const ya = previo.get(it.id) as { estado: string; resultado_json: string } | undefined;
    if (ya) {
      const r = JSON.parse(ya.resultado_json) as { error?: string; datos?: Resultado };
      out.push({ id: it.id, estado: ya.estado === 'rechazado' ? 'rechazado' : 'duplicado', ...r });
      continue;
    }
    let res: ResultadoEnvio;
    try {
      res = transaction(ctx.db, () => {
        const tipo = TIPOS[it.tipo];
        if (!tipo) throw new Rechazo('Tipo de envío desconocido');
        if (!permisos[tipo.permiso]) throw new Rechazo('Este código no tiene permiso para eso');
        const t = Date.parse(it.creadoEn);
        if (!Number.isFinite(t)) throw new Rechazo('Fecha no válida');
        if (t > ahora.getTime() + MARGEN_FUTURO_MS) throw new Rechazo('La fecha está en el futuro');
        if (t < ahora.getTime() - DIAS_ATRAS * 86_400_000) throw new Rechazo(`Tiene más de ${DIAS_ATRAS} días; apúntalo en el PC`);
        const datos = tipo.tratar(ctx, it, new Date(t));
        guardar.run(it.id, it.tipo, new Date(t).toISOString(), ahora.toISOString(), 'ok', JSON.stringify({ datos }));
        return { id: it.id, estado: 'ok' as const, datos };
      });
    } catch (err) {
      if (!(err instanceof Rechazo)) throw err;
      res = { id: it.id, estado: 'rechazado', error: err.message };
      const creado = Number.isFinite(Date.parse(it.creadoEn)) ? new Date(Date.parse(it.creadoEn)).toISOString() : ahora.toISOString();
      guardar.run(it.id, it.tipo.slice(0, 30), creado, ahora.toISOString(), 'rechazado', JSON.stringify({ error: err.message }));
    }
    out.push(res);
  }
  return out;
}

function limpiar(ctx: AppContext, ahora: Date) {
  ctx.db.prepare('DELETE FROM ios_envios WHERE recibido_en < ?').run(new Date(ahora.getTime() - DIAS_REGISTRO * 86_400_000).toISOString());
}

export function ultimosEnvios(ctx: AppContext, limit: number) {
  const filas = ctx.db
    .prepare('SELECT id, tipo, creado_en, recibido_en, estado, resultado_json FROM ios_envios ORDER BY recibido_en DESC LIMIT ?')
    .all(limit) as { id: string; tipo: string; creado_en: string; recibido_en: string; estado: string; resultado_json: string }[];
  return filas.map((f) => {
    const r = JSON.parse(f.resultado_json) as { error?: string; datos?: { resumen?: string } };
    return { id: f.id, tipo: f.tipo, creadoEn: f.creado_en, recibidoEn: f.recibido_en, estado: f.estado, resumen: r.datos?.resumen ?? null, error: r.error ?? null };
  });
}
