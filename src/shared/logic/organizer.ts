// Organizador del día (rediseño 2026-12, entrega D): reglas puras.
// Orden de las reglas: 1) lo fijo no se mueve; 2) importancia (nueve niveles, ver `nivel`) antes que energía;
// 3) las fechas límite se respetan; 4) con energía 1-2, máximo 6 h y 15 min entre bloques;
// 5) con energía baja, lo exigente no abre el día; 6) si algo se aplaza, no entra nada
// menos importante en su lugar. `planificar` es el modo sin IA; `validatePlan` revisa
// cualquier plan (también el de la IA) antes de enseñarlo.

import type { Priority } from '../types';

export interface EventoFijo {
  id: string;
  title: string;
  start: string; // HH:MM
  end: string;
}

export interface TareaPendiente {
  id: string;
  title: string;
  prioridad: Priority;
  minutos: number;
  exigente: boolean;
  dueDate: string | null;
  dueTime: string | null;
}

export interface EntradaPlan {
  date: string;
  energia: number; // 1-5
  animo: number; // 1-5
  imprevistoMin: number;
  inicio: string;
  fin: string;
  eventos: EventoFijo[];
  tareas: TareaPendiente[];
}

export interface Bloque {
  id: string;
  title: string;
  start: string;
  end: string;
  fijo: boolean;
  taskId: string | null;
  prioridad?: Priority;
  exigente?: boolean;
}

export interface Plan {
  antes: Bloque[];
  despues: Bloque[];
  porQue: string[];
  aplazadas: string[];
}

export const INICIO_DIA = '10:00';
export const FIN_DIA = '18:00';
export const COMIDA: EventoFijo = { id: 'comida', title: 'Comida', start: '14:00', end: '16:00' };
/** Los proyectos de cursos (nombre «Curso …») no entran en el día ni en el selector de la terminal. */
export const PREFIJO_CURSO = 'Curso ';

// Orden de Dani (2026-12-10): 1 es lo primero. «pronto» = vence hoy o en los próximos días.
const NIVEL = {
  pronto: { alta: 1, media: 3, baja: 6 },
  atrasada: { alta: 2, media: 4, baja: 7 },
  sinFecha: { alta: 5, media: 8, baja: 9 },
} satisfies Record<string, Record<Priority, number>>;

export const nivel = (date: string, t: { prioridad: Priority; dueDate: string | null }): number =>
  NIVEL[t.dueDate === null ? 'sinFecha' : t.dueDate < date ? 'atrasada' : 'pronto'][t.prioridad];
export const CARGA_MAX_BAJA = 360;
export const DESCANSO_BAJA = 15;

export const aMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
export const aHora = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Duración estimada de una tarea a partir de su peso (30 min por punto, entre 15 min y 3 h). */
export const estimarMinutos = (weight: number) => Math.min(180, Math.max(15, Math.round((weight || 1) * 30)));

export const energiaBaja = (e: EntradaPlan) => e.energia <= 2;
const finUtil = (e: EntradaPlan) => aMin(e.fin) - Math.max(0, e.imprevistoMin);
const limite = (e: EntradaPlan, t: TareaPendiente) => (t.dueDate === e.date && t.dueTime ? aMin(t.dueTime) : null);

const bloqueFijo = (ev: EventoFijo): Bloque => ({ id: ev.id, title: ev.title, start: ev.start, end: ev.end, fijo: true, taskId: null });

/** Orden de llegada: nivel, después la fecha más antigua, después la hora límite de hoy. */
export function ordenTareas(e: EntradaPlan): TareaPendiente[] {
  return e.tareas
    .map((t, i) => ({ t, i }))
    .sort((a, b) => nivel(e.date, a.t) - nivel(e.date, b.t) || (a.t.dueDate ?? '').localeCompare(b.t.dueDate ?? '') || (limite(e, a.t) ?? 9999) - (limite(e, b.t) ?? 9999) || a.i - b.i)
    .map((x) => x.t);
}

const solapa = (a1: number, a2: number, b1: number, b2: number) => a1 < b2 && b1 < a2;

/** Plan sin IA: voraz por orden de importancia y limpieza hasta cumplir todas las reglas. */
export function planificar(e: EntradaPlan): Plan {
  const baja = energiaBaja(e);
  const fijos = e.eventos.map(bloqueFijo);
  const ini = aMin(e.inicio);
  const fin = finUtil(e);
  const puestos: Bloque[] = [];
  const carga = () => puestos.reduce((a, b) => a + aMin(b.end) - aMin(b.start), 0);

  const hueco = (t: TareaPendiente): number | null => {
    if (baja && carga() + t.minutos > CARGA_MAX_BAJA) return null;
    const lim = limite(e, t);
    const tope = Math.min(fin, lim ?? fin);
    const minAbrir = baja && t.exigente ? Math.min(...puestos.filter((b) => !b.exigente).map((b) => aMin(b.start)), Infinity) : -Infinity;
    if (baja && t.exigente && minAbrir === Infinity) return null;
    const candidatos = [ini, ...fijos.map((b) => aMin(b.end)), ...puestos.map((b) => aMin(b.end) + (baja ? DESCANSO_BAJA : 0))].filter((x) => x >= ini).sort((a, b) => a - b);
    for (const s of candidatos) {
      const f = s + t.minutos;
      if (f > tope || s <= minAbrir) continue;
      if (fijos.some((b) => solapa(s, f, aMin(b.start), aMin(b.end)))) continue;
      const pausa = baja ? DESCANSO_BAJA : 0;
      if (puestos.some((b) => solapa(s - pausa, f + pausa, aMin(b.start), aMin(b.end)))) continue;
      return s;
    }
    return null;
  };
  const poner = (t: TareaPendiente, s: number) =>
    puestos.push({ id: `p-${t.id}`, title: t.title, start: aHora(s), end: aHora(s + t.minutos), fijo: false, taskId: t.id, prioridad: t.prioridad, exigente: t.exigente });

  let corte = Infinity; // nivel de la tarea más importante aplazada
  const esperando: TareaPendiente[] = [];
  const reintentar = () => {
    for (let i = 0; i < esperando.length; ) {
      const s = hueco(esperando[i]!);
      if (s === null) i++;
      else {
        poner(esperando[i]!, s);
        esperando.splice(i, 1);
      }
    }
  };
  for (const t of ordenTareas(e)) {
    if (nivel(e.date, t) > corte) continue;
    const s = hueco(t);
    if (s !== null) {
      poner(t, s);
      if (!t.exigente) reintentar();
    } else if (baja && t.exigente && !puestos.some((b) => !b.exigente)) esperando.push(t);
    else corte = Math.min(corte, nivel(e.date, t));
  }

  // Limpieza: lo que no cabe arrastra a lo menos importante (regla 6) y lo exigente no abre el día (regla 5).
  for (let cambio = true; cambio; ) {
    cambio = false;
    const fuera = e.tareas.filter((t) => !puestos.some((b) => b.taskId === t.id));
    const min = Math.min(...fuera.map((t) => nivel(e.date, t)), Infinity);
    for (let i = puestos.length - 1; i >= 0; i--)
      if (nivel(e.date, e.tareas.find((t) => t.id === puestos[i]!.taskId)!) > min) {
        puestos.splice(i, 1);
        cambio = true;
      }
    const primero = [...puestos].sort((a, b) => aMin(a.start) - aMin(b.start))[0];
    if (baja && primero?.exigente) {
      puestos.splice(puestos.indexOf(primero), 1);
      cambio = true;
    }
  }

  const puestosIds = new Set(puestos.map((b) => b.taskId));
  const aplazadas = ordenTareas(e).filter((t) => !puestosIds.has(t.id)).map((t) => t.id);
  const porQue: string[] = [];
  porQue.push(baja ? `Energía baja (${e.energia}/5): como mucho 6 h de tareas, 15 min de descanso entre bloques y lo exigente no abre el día.` : `Energía ${e.energia}/5: se ordena por prioridad y fecha y se llena el día de ${e.inicio} a ${e.fin}.`);
  if (fijos.length) porQue.push(`${fijos.length === 1 ? 'El evento fijo se queda' : `Los ${fijos.length} eventos fijos se quedan`} donde está${fijos.length === 1 ? '' : 'n'}.`);
  if (e.tareas.some((t) => t.dueDate !== null)) porQue.push('Con la misma prioridad, lo que vence pronto va antes que lo atrasado.');
  if (e.imprevistoMin > 0) porQue.push(`Reservo ${e.imprevistoMin} min al final del día para imprevistos.`);
  if (aplazadas.length) porQue.push(`Aplazo ${aplazadas.length === 1 ? '1 tarea' : `${aplazadas.length} tareas`}: no caben hoy sin romper las reglas, y nada menos importante ocupa su sitio.`);
  if (e.animo <= 2) porQue.push('Ánimo bajo: el plan no añade nada que no sea necesario.');

  const porHora = (a: Bloque, b: Bloque) => aMin(a.start) - aMin(b.start);
  return { antes: [...fijos].sort(porHora), despues: [...fijos, ...puestos].sort(porHora), porQue, aplazadas };
}

/** Lista de reglas que rompe un plan (vacía si es válido). */
export function validatePlan(e: EntradaPlan, p: Plan): string[] {
  const err: string[] = [];
  const baja = energiaBaja(e);
  const ini = aMin(e.inicio);
  const fin = finUtil(e);
  const fijos = p.despues.filter((b) => b.fijo);
  const prop = p.despues.filter((b) => !b.fijo);

  // 1) Lo fijo no se mueve.
  for (const ev of e.eventos) {
    const b = fijos.find((x) => x.id === ev.id);
    if (!b) err.push(`Falta el evento fijo «${ev.title}»`);
    else if (b.start !== ev.start || b.end !== ev.end) err.push(`Se ha movido el evento fijo «${ev.title}»`);
  }
  for (const b of fijos) if (!e.eventos.some((ev) => ev.id === b.id)) err.push(`«${b.title}» no es un evento fijo del calendario`);

  // Tareas: existen, una vez, con su duración, en horario y sin choques.
  const vistas = new Set<string>();
  for (const b of prop) {
    const t = e.tareas.find((x) => x.id === b.taskId);
    if (!t) {
      err.push(`La tarea «${b.title}» no existe (inventada)`);
      continue;
    }
    if (vistas.has(t.id)) err.push(`«${t.title}» aparece dos veces`);
    vistas.add(t.id);
    const s = aMin(b.start);
    const f = aMin(b.end);
    if (!/^\d{2}:\d{2}$/.test(b.start) || !/^\d{2}:\d{2}$/.test(b.end) || f <= s) err.push(`«${t.title}» tiene una hora no válida`);
    if (f - s !== t.minutos) err.push(`«${t.title}» dura ${f - s} min y debería durar ${t.minutos}`);
    if (s < ini || f > fin) err.push(`«${t.title}» queda fuera del horario (${e.inicio}–${aHora(fin)})`);
    for (const o of p.despues) if (o !== b && solapa(s, f, aMin(o.start), aMin(o.end))) err.push(`«${t.title}» choca con «${o.title}»`);
    const lim = limite(e, t);
    if (lim !== null && f > lim) err.push(`«${t.title}» acaba después de su fecha límite (${t.dueTime})`);
  }
  const aplazadas = new Set(p.aplazadas);
  for (const t of e.tareas) if (!vistas.has(t.id) && !aplazadas.has(t.id)) err.push(`Falta la tarea «${t.title}» (ni en el plan ni aplazada)`);
  for (const id of p.aplazadas) if (vistas.has(id)) err.push(`La tarea ${id} está a la vez en el plan y aplazada`);

  // 4) y 5) Energía baja.
  if (baja) {
    const orden = [...prop].sort((a, b) => aMin(a.start) - aMin(b.start));
    const total = orden.reduce((a, b) => a + Math.max(0, aMin(b.end) - aMin(b.start)), 0);
    if (total > CARGA_MAX_BAJA) err.push(`Con energía baja el día no puede pasar de 6 h de tareas (lleva ${Math.round((total / 60) * 10) / 10} h)`);
    for (let i = 1; i < orden.length; i++) if (aMin(orden[i]!.start) - aMin(orden[i - 1]!.end) < DESCANSO_BAJA) err.push(`Faltan 15 min de descanso antes de «${orden[i]!.title}»`);
    const primera = e.tareas.find((t) => t.id === orden[0]?.taskId);
    if (primera?.exigente) err.push(`Con energía baja, «${primera.title}» es exigente y no puede abrir el día`);
  }

  // 6) Si algo se aplaza, nada menos importante en su lugar.
  const min = Math.min(...e.tareas.filter((t) => aplazadas.has(t.id)).map((t) => nivel(e.date, t)), Infinity);
  for (const id of vistas) {
    const t = e.tareas.find((x) => x.id === id)!;
    if (nivel(e.date, t) > min) err.push(`«${t.title}» es menos importante que algo aplazado y no puede ocupar su sitio`);
  }
  return err;
}
